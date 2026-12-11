// Supabase Edge Function: WhatsApp por QR Code (Evolution API num servidor próprio).
// Publicar SEM exigir login, porque a Evolution também chama aqui (os avisos levam ?t=<senha>):
//   supabase functions deploy whatsapp-qr --no-verify-jwt
// Tela (com o login do master no cabeçalho Authorization):
//   { acao:'criar', nome }       -> cria a instância no servidor e o número no CRM (tipo 'qr')
//   { acao:'qr', conta_id }      -> devolve o QR Code (imagem base64) para escanear
//   { acao:'estado', conta_id }  -> open | connecting | close
//   { acao:'sair', conta_id }    -> desconecta o celular
//   { acao:'apagar', conta_id }  -> desconecta e apaga a instância (as conversas ficam)
//   { acao:'fotos', conta_id, numeros:[...] } -> { fotos: { numero: url|null } } (qualquer usuário da empresa)
//   { acao:'reimportar', conta_id, pagina } -> relê as mensagens guardadas no servidor (5 mil por chamada) e importa
//                                    as que faltam; devolve { proxima, paginas, novas } (a tela chama até acabar)
//   { acao:'historico', conta_id } -> liga o histórico completo e desconecta; ao ler o QR de novo,
//                                    o WhatsApp manda as conversas antigas (evento MESSAGES_SET), que entram encerradas
// Avisos da Evolution: POST ?t=<senha>&i=<instância> com { event, instance, data }
import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors } from "../_shared/meta.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Evo = { url: string; chave: string; webhook: string };
async function evoDe(empresa: string): Promise<Evo | null> {
  const { data } = await admin.rpc("wa_evolution", { p_empresa: empresa });
  return data?.url && data?.chave ? data as Evo : null;
}
async function chamar(evo: Evo, caminho: string, metodo = "GET", corpo?: unknown) {
  const r = await fetch(`${evo.url}${caminho}`, {
    method: metodo, headers: { apikey: evo.chave, "Content-Type": "application/json" },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}
const EVENTOS = ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "MESSAGES_SET", "CONNECTION_UPDATE", "QRCODE_UPDATED",
  "LABELS_EDIT", "LABELS_ASSOCIATION", "CONTACTS_UPSERT"];
// Cores das etiquetas do WhatsApp Business (o WhatsApp manda só o número da cor)
const CORES = ["#ff9485", "#64c4ff", "#ffd429", "#dfaef0", "#99b6c1", "#55ccb3", "#ff9dff", "#d3a91d", "#6d7cce", "#d7e752",
  "#00d0e2", "#ffc5c7", "#93ceac", "#f74848", "#00a0f2", "#83e422", "#ffaf04", "#b5ebff", "#9ba6ff", "#9368cf"];
const corDe = (c: unknown) => typeof c === "string" && c.startsWith("#") ? c : CORES[Number(c ?? 0) % CORES.length] ?? null;
// Etiquetas e nomes da agenda do celular (servidor -> CRM)
async function sincronizar(evo: Evo, inst: string, pn: string) {
  const out = { etiquetas: 0, nomes: 0 };
  const lb = await chamar(evo, `/label/findLabels/${inst}`);
  for (const l of Array.isArray(lb.j) ? lb.j : []) {
    if (!l?.name) continue;
    await admin.rpc("wa_qr_etiqueta", { p_pn: pn, p_nome: l.name, p_cor: corDe(l.color) }); out.etiquetas++;
  }
  const ct = await chamar(evo, `/chat/findContacts/${inst}`, "POST", { where: {} });
  const itens = (Array.isArray(ct.j) ? ct.j : []).filter((c: any) => c?.pushName && !ignorar(String(c.remoteJid ?? "")))
    .map((c: any) => ({ chat: String(c.remoteJid), nome: String(c.pushName) }));
  for (let i = 0; i < itens.length; i += 500) {
    const { data } = await admin.rpc("wa_qr_nomes", { p_pn: pn, p_itens: itens.slice(i, i + 500) });
    out.nomes += Number(data ?? 0);
  }
  return out;
}
const soDig = (x: unknown) => String(x ?? "").replace(/\D/g, "");
// Telefone e código LID da mensagem. O WhatsApp esconde o número de muitos contatos atrás de um código
// ("123@lid"); às vezes manda o telefone junto (remoteJidAlt). Sem telefone, a conversa fica guardada pelo código.
function quem(d: any) {
  const key = d?.key ?? {};
  const jid = String(key.remoteJid ?? "");
  const alt = String(key.remoteJidAlt ?? key.senderPn ?? d?.senderPn ?? "");
  if (jid.endsWith("@lid")) return { jid, lid: jid, fone: alt && !alt.endsWith("@lid") ? soDig(alt) : "" };
  return { jid, lid: alt.endsWith("@lid") ? alt : "", fone: soDig(jid) };
}
const ignorar = (jid: string) => !jid || jid.endsWith("@g.us") || jid === "status@broadcast" || jid.endsWith("@newsletter");
// Número para mandar pela Evolution: telefone só com dígitos ou o código "@lid" inteiro
const numEvo = (w: unknown) => String(w ?? "").includes("@") ? String(w) : soDig(w);
const estadoDe = (j: any) => String(j?.instance?.state ?? j?.state ?? "").toLowerCase();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);
  const url = new URL(req.url);
  if (url.searchParams.get("t")) return aviso(req, url);

  const usuario = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return resp({ erro: "Dados inválidos" }, 400); }
  const { data: master } = await usuario.rpc("sou_master");
  if (master !== true && b.acao !== "estado" && b.acao !== "fotos") return resp({ erro: "Somente o master pode ligar números." }, 403);
  const { data: emp } = await usuario.rpc("minha_empresa");
  if (!emp) return resp({ erro: "Faça login novamente." }, 401);
  const evo = await evoDe(emp);
  if (!evo) return resp({ erro: "Grave antes o endereço e a chave do servidor (em Configurar WhatsApp)." }, 400);

  try {
    if (b.acao === "criar") {
      const inst = "wisecred-" + crypto.randomUUID().slice(0, 8);
      const nome = String(b.nome ?? "").trim() || "WhatsApp (QR Code)";
      const r = await chamar(evo, "/instance/create", "POST", {
        instanceName: inst, qrcode: true, integration: "WHATSAPP-BAILEYS",
        rejectCall: false, groupsIgnore: true, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false,
        webhook: {
          url: `${URL_SB}/functions/v1/whatsapp-qr?t=${evo.webhook}&i=${inst}`, byEvents: false, base64: true,
          events: EVENTOS,
        },
      });
      if (!r.ok) return resp({ erro: msgEvo(r) }, 502);
      const { data: conta, error } = await admin.from("wa_contas").insert({
        empresa_id: emp, nome, phone_number_id: `qr:${inst}`, tipo: "qr", qr_status: "connecting", ativa: true,
      }).select("id,nome,phone_number_id,tipo,qr_status").single();
      if (error) return resp({ erro: error.message }, 500);
      const qr = r.j?.qrcode?.base64 ?? null;
      return resp({ ok: true, conta, qr });
    }

    const { data: conta } = await usuario.from("wa_contas").select("id,empresa_id,phone_number_id,tipo").eq("id", b.conta_id).maybeSingle();
    if (!conta || conta.tipo !== "qr") return resp({ erro: "Número por QR Code não encontrado." }, 404);
    const inst = String(conta.phone_number_id).slice(3);

    if (b.acao === "qr") {
      const e = await chamar(evo, `/instance/connectionState/${inst}`);
      if (estadoDe(e.j) === "open") { await admin.rpc("wa_qr_status", { p_phone_number_id: conta.phone_number_id, p_status: "open" }); return resp({ ok: true, estado: "open" }); }
      const r = await chamar(evo, `/instance/connect/${inst}`);
      if (!r.ok) return resp({ erro: msgEvo(r) }, 502);
      return resp({ ok: true, estado: "connecting", qr: r.j?.base64 ?? r.j?.qrcode?.base64 ?? null, codigo: r.j?.pairingCode ?? null });
    }
    if (b.acao === "estado") {
      const r = await chamar(evo, `/instance/connectionState/${inst}`);
      const est = r.ok ? estadoDe(r.j) || "close" : "close";
      await admin.rpc("wa_qr_status", { p_phone_number_id: conta.phone_number_id, p_status: est });
      return resp({ ok: true, estado: est });
    }
    if (b.acao === "fotos") {
      const nums = (Array.isArray(b.numeros) ? b.numeros : []).map(numEvo).filter(Boolean).slice(0, 25);
      const fotos: Record<string, string | null> = {};
      await Promise.all(nums.map(async (n: string) => {
        try {
          const r = await chamar(evo, `/chat/fetchProfilePictureUrl/${inst}`, "POST", { number: n });
          const u = r.ok ? (r.j?.profilePictureUrl ?? null) : null;
          fotos[n] = typeof u === "string" && u.startsWith("https://") ? u : null;
        } catch { fotos[n] = null; }
      }));
      return resp({ ok: true, fotos });
    }
    if (b.acao === "reimportar") {
      const ini = Math.max(1, Number(b.pagina ?? 1) | 0);
      let paginas = 0, novas = 0, lidas = 0, proxima: number | null = null;
      let sinc: { etiquetas: number; nomes: number } | null = null;
      if (ini === 1) {
        // liga os avisos de etiquetas e agenda e já traz o que o servidor tem
        await chamar(evo, `/webhook/set/${inst}`, "POST", { webhook: {
          enabled: true, url: `${URL_SB}/functions/v1/whatsapp-qr?t=${evo.webhook}&i=${inst}`, byEvents: false, base64: true, events: EVENTOS } });
        sinc = await sincronizar(evo, inst, conta.phone_number_id);
      }
      for (let p = ini; p < ini + 5; p++) {
        const r = await chamar(evo, `/chat/findMessages/${inst}`, "POST", { page: p, offset: 1000 });
        if (!r.ok) return resp({ erro: msgEvo(r) }, 502);
        const recs = r.j?.messages?.records ?? [];
        paginas = Number(r.j?.messages?.pages ?? 0);
        if (!recs.length) { proxima = null; break; }
        lidas += recs.length;
        novas += (await importar(conta.phone_number_id, recs)).novas;
        proxima = p < paginas ? p + 1 : null;
        if (!proxima) break;
      }
      if (!proxima) await sincronizar(evo, inst, conta.phone_number_id); // nomes de novo, agora com as conversas novas
      return resp({ ok: true, proxima, paginas, lidas, novas, sinc });
    }
    if (b.acao === "historico") {
      // 1) histórico completo ligado  2) aviso das mensagens antigas ligado  3) desconecta para ler o QR de novo
      const s = await chamar(evo, `/settings/set/${inst}`, "POST", {
        rejectCall: false, msgCall: "", groupsIgnore: true, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: true,
      });
      if (!s.ok) return resp({ erro: msgEvo(s) }, 502);
      const w = await chamar(evo, `/webhook/set/${inst}`, "POST", { webhook: {
        enabled: true, url: `${URL_SB}/functions/v1/whatsapp-qr?t=${evo.webhook}&i=${inst}`, byEvents: false, base64: true, events: EVENTOS } });
      if (!w.ok) return resp({ erro: msgEvo(w) }, 502);
      await chamar(evo, `/instance/logout/${inst}`, "DELETE");
      await admin.rpc("wa_qr_status", { p_phone_number_id: conta.phone_number_id, p_status: "close" });
      return resp({ ok: true });
    }
    if (b.acao === "sair" || b.acao === "apagar") {
      await chamar(evo, `/instance/logout/${inst}`, "DELETE");
      if (b.acao === "apagar") {
        await chamar(evo, `/instance/delete/${inst}`, "DELETE");
        await admin.from("wa_contas").update({ ativa: false, qr_status: "close" }).eq("id", conta.id);
      } else await admin.rpc("wa_qr_status", { p_phone_number_id: conta.phone_number_id, p_status: "close" });
      return resp({ ok: true });
    }
    return resp({ erro: "Ação inválida." }, 400);
  } catch (e) {
    return resp({ erro: "Não consegui falar com o servidor do QR Code: " + String((e as Error).message ?? e) }, 502);
  }
});

function msgEvo(r: { status: number; j: any }) {
  const m = r.j?.response?.message ?? r.j?.message ?? r.j?.error;
  return `O servidor do QR Code respondeu ${r.status}${m ? ": " + (Array.isArray(m) ? m.join("; ") : typeof m === "string" ? m : JSON.stringify(m)) : ""}`;
}

// ---------- avisos que a Evolution manda (mensagens, status, conexão) ----------
async function aviso(req: Request, url: URL) {
  const { data: segredo } = await admin.rpc("wa_evolution", { p_empresa: null });
  if (!segredo?.webhook || url.searchParams.get("t") !== segredo.webhook) return new Response("Proibido", { status: 403 });
  let p: any;
  try { p = await req.json(); } catch { return new Response("JSON inválido", { status: 400 }); }
  const inst = String(p.instance ?? url.searchParams.get("i") ?? "");
  const pn = `qr:${inst}`;
  const { data: conta } = await admin.from("wa_contas").select("id,empresa_id,phone_number_id").eq("phone_number_id", pn).eq("ativa", true).maybeSingle();
  if (!conta) return new Response("ok");
  const ev = String(p.event ?? "").toLowerCase().replace(/_/g, ".");
  const tarefas: Promise<unknown>[] = [];

  if (ev === "connection.update") {
    const est = String(p.data?.state ?? "").toLowerCase();
    const numero = soDig(p.data?.wuid ?? p.sender ?? "");
    if (est) await admin.rpc("wa_qr_status", { p_phone_number_id: pn, p_status: est, p_numero: numero ? "+" + numero : null });
  } else if (ev === "qrcode.updated") {
    await admin.rpc("wa_qr_status", { p_phone_number_id: pn, p_status: "connecting" });
  } else if (ev === "messages.set") {
    // Histórico do celular (depois de ler o QR com o histórico completo ligado)
    const lista = Array.isArray(p.data) ? p.data : Array.isArray(p.data?.messages) ? p.data.messages : [];
    tarefas.push(importar(pn, lista));
  } else if (ev === "messages.upsert") {
    const lista = Array.isArray(p.data) ? p.data : [p.data];
    // Mensagem com mais de 24 h (histórico reenviado ao reconectar) entra como histórico: nunca dispara resposta automática
    const limite = Date.now() / 1000 - 24 * 3600;
    const antigas = lista.filter((d: any) => Number(d?.messageTimestamp ?? Infinity) < limite);
    if (antigas.length) tarefas.push(importar(pn, antigas));
    for (const d of lista) if (!antigas.includes(d)) tarefas.push(mensagem(conta, pn, d));
  } else if (ev === "labels.edit") {
    const l = p.data ?? {};
    if (l.name && !l.deleted) await admin.rpc("wa_qr_etiqueta", { p_pn: pn, p_nome: l.name, p_cor: corDe(l.color) });
  } else if (ev === "labels.association") {
    const a = p.data ?? {};
    const chat = String(a.chatId ?? a.association?.chatId ?? ""), id = String(a.labelId ?? a.association?.labelId ?? "");
    const evo = await evoDe(conta.empresa_id);
    if (evo && chat && id) {
      const lb = await chamar(evo, `/label/findLabels/${inst}`);
      const l = (Array.isArray(lb.j) ? lb.j : []).find((x: any) => String(x.id) === id);
      if (l?.name) await admin.rpc("wa_qr_etiquetar", { p_pn: pn, p_chat: chat, p_nome: l.name, p_add: String(a.type ?? "add") !== "remove" });
    }
  } else if (ev === "contacts.upsert") {
    // Agenda do celular: o nome salvo vira o nome da conversa
    const lista = (Array.isArray(p.data) ? p.data : [p.data]).filter((c: any) => c?.pushName && c?.remoteJid && !ignorar(String(c.remoteJid)))
      .map((c: any) => ({ chat: String(c.remoteJid), nome: String(c.pushName) }));
    if (lista.length) tarefas.push(admin.rpc("wa_qr_nomes", { p_pn: pn, p_itens: lista }) as unknown as Promise<unknown>);
  } else if (ev === "messages.update") {
    const lista = Array.isArray(p.data) ? p.data : [p.data];
    const mapa: Record<string, string> = { SERVER_ACK: "sent", DELIVERY_ACK: "delivered", READ: "read", PLAYED: "read", ERROR: "failed" };
    const statuses = lista.map((d: any) => ({ id: d?.keyId ?? d?.key?.id ?? d?.messageId, status: mapa[String(d?.status ?? d?.update?.status ?? "").toUpperCase()],
      timestamp: String(Math.floor(Date.now() / 1000)) })).filter((s: any) => s.id && s.status);
    if (statuses.length) await admin.rpc("wa_processar_webhook", { payload: metaPayload(pn, [], [], statuses) });
  }
  const t = Promise.all(tarefas);
  // @ts-ignore EdgeRuntime existe no Supabase
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(t); else await t;
  return new Response("ok");
}

const metaPayload = (pn: string, contatos: unknown[], mensagens: unknown[], statuses: unknown[] = []) =>
  ({ object: "whatsapp_business_account", origem: "evolution", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: pn }, contacts: contatos, messages: mensagens, statuses } }] }] });

// Converte a mensagem da Evolution para o formato da Meta e usa o mesmo processamento do número oficial
async function mensagem(conta: any, pn: string, d: any) {
  try {
    const key = d?.key ?? {};
    const q = quem(d);
    if (ignorar(q.jid)) return;
    let fone = q.fone;
    if (q.lid) {
      const { data: w, error: el } = await admin.rpc("wa_qr_lid", { p_pn: pn, p_lid: q.lid, p_fone: q.fone || null });
      if (!el && w) fone = String(w);
    }
    if (!fone) return;
    const id = String(key.id ?? "");
    const bruto = d?.message ?? {};
    const msg = desembrulhar(bruto);
    const ts = String(d?.messageTimestamp?.low ?? d?.messageTimestamp ?? Math.floor(Date.now() / 1000));
    const ctxId = msg?.extendedTextMessage?.contextInfo?.stanzaId ?? msg?.[Object.keys(msg).find((k) => !TECNICAS.has(k)) ?? ""]?.contextInfo?.stanzaId;

    // Mensagem apagada no WhatsApp: continua no CRM, só ganha o aviso de que foi apagada
    const pm = msg.protocolMessage;
    if (pm) {
      const apagou = pm.type == null || pm.type === 0 || String(pm.type).toUpperCase() === "REVOKE";
      if (apagou && pm.key?.id) await admin.rpc("wa_qr_apagada", { p_pn: pn, p_wamid: String(pm.key.id) });
      return;
    }
    // só chaves técnicas (sem conteúdo): nada a mostrar
    if (!Object.keys(msg).some((k) => !TECNICAS.has(k))) return;

    // Mensagem que saiu pelo próprio celular (ou o eco do que o CRM mandou)
    if (key.fromMe) {
      if (msg.reactionMessage) return;
      // dá tempo de o CRM gravar o código da mensagem que ele mesmo mandou, para o eco não entrar duplicado
      await new Promise((r) => setTimeout(r, 2500));
      const { data: ja } = await admin.from("wa_mensagens").select("id").eq("wamid", id).maybeSingle();
      if (ja) return;
      const ct = conteudoSaida(msg);
      if (!ct) return;
      const b64 = ct.o ? await baseDe(conta, inst(pn), id, bruto, d) : null;
      const mime = String(ct.o?.mimetype ?? "application/octet-stream");
      const texto = b64 || !ct.rotulo ? ct.texto : ct.rotulo + (ct.texto ? " " + ct.texto : "");
      const midia = b64 ? { mime, nome: ct.o?.fileName ?? null } : null;
      const { data: r, error } = await admin.rpc("wa_qr_saida", { p_pn: pn, p_fone: fone, p_lid: q.lid || null, p_wamid: id,
        p_tipo: ct.tipo, p_texto: texto, p_midia: midia, p_ts: Number(ts) || null, p_responde_a: ctxId ?? null });
      if (error) { console.error("qr saida", error); return; }
      if (r?.mensagem_id && b64) await salvarArquivo(r.empresa_id, r.conversa_id, r.mensagem_id, mime, b64);
      return;
    }

    let m: Record<string, unknown> = { from: fone, id, timestamp: ts };
    if (ctxId) m.context = { id: ctxId };
    const midia = (tipo: string, o: any) => ({ id: "evo:" + id, mime_type: o?.mimetype, caption: o?.caption, filename: o?.fileName });
    if (msg.conversation || msg.extendedTextMessage) m = { ...m, type: "text", text: { body: msg.conversation ?? msg.extendedTextMessage?.text ?? "" } };
    else if (msg.imageMessage) m = { ...m, type: "image", image: midia("image", msg.imageMessage) };
    else if (msg.videoMessage || msg.ptvMessage) m = { ...m, type: "video", video: midia("video", msg.videoMessage ?? msg.ptvMessage) };
    else if (msg.audioMessage) m = { ...m, type: "audio", audio: midia("audio", msg.audioMessage) };
    else if (msg.documentMessage || msg.documentWithCaptionMessage) {
      const o = msg.documentMessage ?? msg.documentWithCaptionMessage?.message?.documentMessage;
      m = { ...m, type: "document", document: midia("document", o) };
    } else if (msg.stickerMessage) m = { ...m, type: "sticker", sticker: midia("sticker", msg.stickerMessage) };
    else if (msg.reactionMessage) m = { ...m, type: "reaction", reaction: { message_id: msg.reactionMessage?.key?.id, emoji: msg.reactionMessage?.text ?? "" } };
    else if (msg.locationMessage) m = { ...m, type: "location", location: { latitude: msg.locationMessage.degreesLatitude, longitude: msg.locationMessage.degreesLongitude, name: msg.locationMessage.name } };
    else if (msg.contactMessage) m = { ...m, type: "contacts", contacts: [{ name: { formatted_name: msg.contactMessage.displayName }, phones: [{ phone: (String(msg.contactMessage.vcard ?? "").match(/waid=(\d+)/) ?? [])[1] ?? "" }] }] };
    else if (msg.buttonsResponseMessage || msg.listResponseMessage) m = { ...m, type: "text", text: { body: msg.buttonsResponseMessage?.selectedDisplayText ?? msg.listResponseMessage?.title ?? "" } };
    else if (msg.pollCreationMessage || msg.pollCreationMessageV3) m = { ...m, type: "text", text: { body: "📊 Enquete: " + ((msg.pollCreationMessage ?? msg.pollCreationMessageV3)?.name ?? "") } };
    else if (msg.contactsArrayMessage) m = { ...m, type: "text", text: { body: "👤 Contatos: " + ((msg.contactsArrayMessage.contacts ?? []).map((c: any) => c?.displayName).filter(Boolean).join(", ")) } };
    else if (msg.liveLocationMessage) m = { ...m, type: "location", location: { latitude: msg.liveLocationMessage.degreesLatitude, longitude: msg.liveLocationMessage.degreesLongitude, name: "Localização em tempo real" } };
    else m = { ...m, type: "text", text: { body: "(tipo de mensagem não suportado)" } };

    const { data: itens, error } = await admin.rpc("wa_processar_webhook", {
      payload: metaPayload(pn, [{ wa_id: fone, profile: { name: d?.pushName ?? null } }], [m]),
    });
    if (error) { console.error("qr processar", error); return; }

    for (const it of (itens ?? []) as any[]) {
      if (it.media_id) {
        const b64 = await baseDe(conta, inst(pn), id, bruto, d);
        if (!b64) { console.error("qr midia sem arquivo", id); continue; }
        await salvarArquivo(it.empresa_id, it.conversa_id, it.mensagem_id, String(it.mime ?? "application/octet-stream"), b64);
      } else if (it.auto && it.texto) {
        await enviarTexto(conta, it.conversa_id, it.para, it.texto, "sistema");
      }
    }
  } catch (e) { console.error("qr mensagem", e); }
}

const inst = (pn: string) => pn.slice(3);
const TECNICAS = new Set(["messageContextInfo", "base64", "senderKeyDistributionMessage", "mediaUrl"]);
// Tira os envelopes que o WhatsApp põe em volta da mensagem (temporária, visualização única, documento com legenda, edição)
function desembrulhar(msg: any): any {
  let m = msg ?? {};
  for (let i = 0; i < 5; i++) {
    const dentro = m?.ephemeralMessage?.message ?? m?.viewOnceMessage?.message ?? m?.viewOnceMessageV2?.message
      ?? m?.viewOnceMessageV2Extension?.message ?? m?.documentWithCaptionMessage?.message ?? m?.editedMessage?.message;
    if (!dentro) break;
    m = dentro;
  }
  return m;
}
// O que saiu pelo celular, já no formato do CRM. o = parte da mensagem que tem o arquivo
function conteudoSaida(msg: any): { tipo: string; texto: string; o?: any; rotulo?: string } | null {
  const leg = (o: any) => String(o?.caption ?? "");
  if (msg.conversation != null || msg.extendedTextMessage) return { tipo: "text", texto: String(msg.conversation ?? msg.extendedTextMessage?.text ?? "") };
  if (msg.imageMessage) return { tipo: "image", texto: leg(msg.imageMessage), o: msg.imageMessage, rotulo: "📷 Foto" };
  if (msg.videoMessage || msg.ptvMessage) { const o = msg.videoMessage ?? msg.ptvMessage; return { tipo: "video", texto: leg(o), o, rotulo: "🎬 Vídeo" }; }
  if (msg.audioMessage) return { tipo: "audio", texto: "", o: msg.audioMessage, rotulo: "🎤 Áudio" };
  if (msg.documentMessage) return { tipo: "document", texto: leg(msg.documentMessage), o: msg.documentMessage, rotulo: "📄 " + (msg.documentMessage.fileName ?? "Documento") };
  if (msg.stickerMessage) return { tipo: "sticker", texto: "", o: msg.stickerMessage, rotulo: "Figurinha" };
  if (msg.contactMessage) return { tipo: "text", texto: "👤 Contato: " + (msg.contactMessage.displayName ?? "") };
  if (msg.contactsArrayMessage) return { tipo: "text", texto: "👤 Contatos: " + (msg.contactsArrayMessage.contacts ?? []).map((c: any) => c?.displayName).filter(Boolean).join(", ") };
  if (msg.locationMessage || msg.liveLocationMessage) return { tipo: "text", texto: "📍 Localização" + ((msg.locationMessage?.name) ? ": " + msg.locationMessage.name : "") };
  if (msg.pollCreationMessage || msg.pollCreationMessageV3) return { tipo: "text", texto: "📊 Enquete: " + ((msg.pollCreationMessage ?? msg.pollCreationMessageV3)?.name ?? "") };
  if (msg.buttonsResponseMessage || msg.listResponseMessage) return { tipo: "text", texto: msg.buttonsResponseMessage?.selectedDisplayText ?? msg.listResponseMessage?.title ?? "" };
  if (msg.templateMessage || msg.buttonsMessage || msg.listMessage || msg.interactiveMessage) {
    const t = msg.buttonsMessage?.contentText ?? msg.listMessage?.description ?? msg.templateMessage?.hydratedTemplate?.hydratedContentText ?? msg.interactiveMessage?.body?.text ?? "";
    return { tipo: "text", texto: String(t || "(mensagem com botões enviada pelo celular)") };
  }
  return { tipo: "text", texto: "(mensagem enviada pelo celular)" };
}
// Arquivo da mensagem: vem junto no aviso; se não vier (arquivos grandes), pede ao servidor do QR Code
async function baseDe(conta: any, instancia: string, id: string, bruto: any, d: any): Promise<string | null> {
  const b64 = bruto?.base64 ?? d?.base64;
  if (typeof b64 === "string" && b64.length) return b64;
  try {
    const evo = await evoDe(conta.empresa_id);
    if (!evo) return null;
    const r = await chamar(evo, `/chat/getBase64FromMediaMessage/${instancia}`, "POST", { message: { key: { id } }, convertToMp4: false });
    const b = r.ok ? (r.j?.base64 ?? null) : null;
    return typeof b === "string" && b.length ? b.replace(/^data:[^,]*,/, "") : null;
  } catch { return null; }
}
async function salvarArquivo(empresa: string, conversa: string, mensagem: string, mime: string, b64: string) {
  const ext = (mime.split("/")[1]?.split(";")[0] ?? "bin").trim() || "bin";
  const caminho = `${empresa}/${conversa}/${mensagem}.${ext}`;
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const { error } = await admin.storage.from("whatsapp").upload(caminho, bytes, { contentType: mime, upsert: true });
  if (error) { console.error("qr arquivo", error); return; }
  await admin.rpc("wa_midia_salva", { p_mensagem: mensagem, p_caminho: caminho });
}

// Converte o histórico da Evolution e grava em lotes (conversas encerradas, sem automações)
async function importar(pn: string, lista: any[]) {
  const itens: Record<string, unknown>[] = [];
  for (const d of lista) {
    const key = d?.key ?? {};
    const q = quem(d);
    if (ignorar(q.jid)) continue;
    const fone = q.fone, lid = q.lid;
    const msg = desembrulhar(d?.message ?? {});
    if ((!fone && !lid) || !key.id || msg.protocolMessage || msg.senderKeyDistributionMessage || msg.reactionMessage) continue;
    const texto = textoHistorico(msg);
    if (!texto) continue;
    itens.push({ fone: fone || null, lid: lid || null, nome: key.fromMe ? null : (d?.pushName ?? null), id: String(key.id), dir: key.fromMe ? "saida" : "entrada",
      texto, ts: Number(d?.messageTimestamp?.low ?? d?.messageTimestamp ?? 0) || null });
  }
  let novas = 0;
  for (let i = 0; i < itens.length; i += 400) {
    const { data, error } = await admin.rpc("wa_importar_historico", { p_pn: pn, p_itens: itens.slice(i, i + 400) });
    if (error) { console.error("qr historico", error); break; }
    novas += Number(data ?? 0);
  }
  console.log(`qr historico ${pn}: ${lista.length} recebidas, ${itens.length} validas, ${novas} novas`);
  return { validas: itens.length, novas };
}

function textoHistorico(msg: any): string {
  const m = desembrulhar(msg);
  const leg = (o: any) => (o?.caption ? " " + o.caption : "");
  if (m?.conversation || m?.extendedTextMessage) return m.conversation ?? m.extendedTextMessage?.text ?? "";
  if (m?.imageMessage) return "📷 Foto" + leg(m.imageMessage);
  if (m?.videoMessage) return "🎬 Vídeo" + leg(m.videoMessage);
  if (m?.audioMessage) return "🎤 Áudio";
  if (m?.stickerMessage) return "Figurinha";
  const doc = m?.documentMessage ?? m?.documentWithCaptionMessage?.message?.documentMessage;
  if (doc) return "📄 " + (doc.fileName ?? "Documento") + leg(doc);
  if (m?.contactMessage) return "👤 Contato: " + (m.contactMessage.displayName ?? "");
  if (m?.locationMessage) return "📍 Localização";
  if (m?.buttonsResponseMessage || m?.listResponseMessage) return m.buttonsResponseMessage?.selectedDisplayText ?? m.listResponseMessage?.title ?? "";
  return "";
}

async function enviarTexto(conta: any, conversa: string, para: string, texto: string, autor: string) {
  const evo = await evoDe(conta.empresa_id);
  if (!evo) return;
  const r = await chamar(evo, `/message/sendText/${String(conta.phone_number_id).slice(3)}`, "POST", { number: numEvo(para), text: texto });
  await admin.rpc("wa_registrar_auto", { p_conversa: conversa, p_texto: texto, p_wamid: r.j?.key?.id ?? null,
    p_erro: r.ok ? null : { message: msgEvo(r) }, p_autor: autor });
}
