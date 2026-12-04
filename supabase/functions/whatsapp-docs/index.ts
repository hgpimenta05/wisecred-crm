// Supabase Edge Function: copia fotos e documentos que o cliente mandou pelo
// WhatsApp para a pasta "Recebidos pelo WhatsApp" da ficha dele no CRM.
// Chamada a cada minuto pelo agendador do banco (pg_cron + pg_net), com o
// cabeçalho x-cron = chave do cofre (wa_cron_chave). verify_jwt = false.
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
const nomeSeguro = (n: string) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\-]+/g, "_").slice(-80);

function nomeArquivo(p: { nome?: string; mime?: string; tipo: string; criado_em: string }) {
  if (p.nome) return p.nome;
  const ext = (p.mime ?? "").split("/")[1]?.split(";")[0] ?? "bin";
  const d = new Date(p.criado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    .replace(/[/:]/g, "-").replace(", ", " ");
  return `${p.tipo === "image" ? "Foto" : "Documento"} WhatsApp ${d}.${ext === "jpeg" ? "jpg" : ext}`;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const { data: chave } = await admin.rpc("wa_cron_chave");
  if (!chave || req.headers.get("x-cron") !== chave) return json({ erro: "Não autorizado" }, 401);

  const { data: lista, error } = await admin.rpc("wa_docs_pendentes", { p_limite: 20 });
  if (error) return json({ erro: error.message }, 500);

  let ok = 0, falhas = 0;
  for (const p of (lista ?? []) as any[]) {
    const nome = nomeArquivo(p);
    try {
      const { data: blob, error: e1 } = await admin.storage.from("whatsapp").download(p.caminho);
      if (e1 || !blob) throw e1 ?? new Error("sem arquivo");
      const caminho = `${p.empresa_id}/${p.cliente_id}/wa${String(p.mensagem_id).replace(/-/g, "")}-${nomeSeguro(nome)}`;
      const { error: e2 } = await admin.storage.from("documentos").upload(caminho, blob, { contentType: p.mime ?? blob.type, upsert: true });
      if (e2) throw e2;
      await admin.rpc("wa_doc_registrar", { p_mensagem: p.mensagem_id, p_cliente: p.cliente_id, p_caminho: caminho, p_nome: nome, p_tipo: p.mime ?? blob.type, p_tamanho: blob.size });
      ok++;
    } catch (e) {
      console.error("doc", p.mensagem_id, e);
      await admin.rpc("wa_doc_registrar", { p_mensagem: p.mensagem_id, p_cliente: p.cliente_id, p_caminho: null, p_nome: nome, p_tipo: null, p_tamanho: null });
      falhas++;
    }
  }
  return json({ copiados: ok, falhas });
});
