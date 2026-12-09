// Supabase Edge Function: o master define a senha de um usuário da própria empresa (como no eCorban).
//   { login: 'email@...', senha: '...' }  -> cria o acesso (já confirmado) ou troca a senha de quem já tem.
// Só o master; o login precisa estar cadastrado em Empresa › Usuários da mesma empresa.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
const URL_SB = Deno.env.get("SUPABASE_URL")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);
  const usuario = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  const { data: eu, error: eErr } = await usuario.rpc("meu_usuario");
  if (eErr || !eu) return resp({ erro: "Acesso não liberado." }, 401);
  if (!(eu as any).master) return resp({ erro: "Só o master define senhas." }, 403);

  let b: Record<string, any>;
  try { b = await req.json(); } catch { return resp({ erro: "Dados inválidos" }, 400); }
  const login = String(b.login ?? "").trim().toLowerCase(), senha = String(b.senha ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(login)) return resp({ erro: "Informe o e-mail de login do usuário." }, 400);
  if (senha.length < 8) return resp({ erro: "A senha precisa ter pelo menos 8 caracteres." }, 400);

  const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u } = await admin.from("usuarios").select("id").eq("empresa_id", (eu as any)._empresa).eq("login", login).maybeSingle();
  if (!u) return resp({ erro: "Esse e-mail não está cadastrado como login de um usuário da empresa. Salve o usuário primeiro." }, 400);

  // procura o acesso existente
  let id: string | null = null;
  for (let page = 1; page <= 50 && !id; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return resp({ erro: `Não consegui consultar os acessos: ${error.message}` }, 502);
    const achou = data.users.find((x) => (x.email ?? "").toLowerCase() === login);
    if (achou) id = achou.id;
    if (data.users.length < 200) break;
  }
  if (id) {
    const { error } = await admin.auth.admin.updateUserById(id, { password: senha, email_confirm: true });
    if (error) return resp({ erro: `Não consegui trocar a senha: ${error.message}` }, 400);
    return resp({ ok: true, criado: false });
  }
  const { error } = await admin.auth.admin.createUser({ email: login, password: senha, email_confirm: true });
  if (error) return resp({ erro: `Não consegui criar o acesso: ${error.message}` }, 400);
  return resp({ ok: true, criado: true });
});
