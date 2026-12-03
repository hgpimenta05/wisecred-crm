// Funções comuns às Edge Functions do WhatsApp (Meta Cloud API).
// Nada de token aqui: tudo vem de variáveis de ambiente ou do Vault.

export const GRAPH = `https://graph.facebook.com/${Deno.env.get("WHATSAPP_GRAPH_VERSION") ?? "v23.0"}`;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// Confere o cabeçalho X-Hub-Signature-256 com o "Chave secreta do app" (META_APP_SECRET).
// Sem isso, qualquer pessoa poderia mandar mensagens falsas para o CRM.
export async function assinaturaValida(corpo: string, cabecalho: string | null, segredo: string): Promise<boolean> {
  if (!cabecalho || !cabecalho.startsWith("sha256=") || !segredo) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const esperado = hex(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(corpo)));
  const recebido = cabecalho.slice(7).toLowerCase();
  if (recebido.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

// Monta o corpo da chamada /messages da Meta
export function corpoEnvio(para: string, tipo: "text" | "template", texto?: string,
  template?: { nome: string; idioma?: string; variaveis?: string[] }, respondeA?: string) {
  const base: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", to: para };
  if (respondeA) base.context = { message_id: respondeA };
  if (tipo === "text") return { ...base, type: "text", text: { body: texto, preview_url: true } };
  const vars = template?.variaveis ?? [];
  return {
    ...base,
    type: "template",
    template: {
      name: template!.nome,
      language: { code: template!.idioma ?? "pt_BR" },
      ...(vars.length ? { components: [{ type: "body", parameters: vars.map((v) => ({ type: "text", text: String(v) })) }] } : {}),
    },
  };
}

export const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("CRM_ORIGEM") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
