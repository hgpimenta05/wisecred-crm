-- =====================================================================
-- Wisecred CRM — WhatsApp oficial (Meta Cloud API)
-- Versão 1 (02/12/2026). Rodar no SQL Editor do Supabase DEPOIS de
-- crm/lancamento/schema-supabase.sql (usa minha_empresa, pode, meu_usuario...).
--
-- Como funciona:
--  * A Meta avisa cada mensagem recebida / status (enviada, entregue, lida)
--    na função "whatsapp-webhook". Ela confere a assinatura e chama
--    wa_processar_webhook(), que grava tudo aqui, já na empresa certa
--    (pelo número de WhatsApp que recebeu) e ligado ao cliente pelo telefone.
--  * Para enviar, a tela chama a função "whatsapp-enviar" com o login do
--    usuário. O banco confere permissão, janela de 24h e opt-out
--    (wa_preparar_envio) antes de a mensagem sair.
--  * O token da Meta de cada empresa fica no cofre do Supabase (Vault),
--    nunca na tela nem em tabela comum.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Números de WhatsApp de cada empresa (uma empresa pode ter vários)
-- ---------------------------------------------------------------------
create table if not exists public.wa_contas (
  id               uuid primary key default gen_random_uuid(),
  empresa_id       uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  nome             text not null default 'WhatsApp',         -- ex.: "Comercial", "Pós-venda"
  phone_number_id  text not null unique,                     -- "Identificação do número de telefone" na Meta
  waba_id          text,                                     -- "Identificação da conta do WhatsApp Business"
  numero_exibicao  text,                                     -- ex.: +55 31 99999-9999
  token_secret_id  uuid,                                     -- referência ao segredo no Vault (não é o token)
  ativa            boolean not null default true,
  criado_em        timestamptz not null default now()
);
alter table public.wa_contas enable row level security;

-- ---------------------------------------------------------------------
-- 2. Conversas (uma por número de cliente em cada número da empresa)
-- ---------------------------------------------------------------------
create table if not exists public.wa_conversas (
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null references public.empresas(id) on delete cascade,
  conta_id           uuid not null references public.wa_contas(id) on delete cascade,
  wa_id              text not null,                 -- telefone do cliente no formato da Meta (5531999999999)
  nome_contato       text,                          -- nome do perfil do WhatsApp
  cliente_id         text,                          -- ligado a public.clientes(id)
  proposta_id        text,                          -- proposta em andamento (opcional)
  atendente          text,                          -- login (e-mail) de quem atende; null = fila
  status             text not null default 'aberta', -- aberta | aguardando | encerrada
  etiquetas          text[] not null default '{}',
  ultima_msg_em      timestamptz,
  ultima_msg_texto   text,
  ultima_entrada_em  timestamptz,                   -- última mensagem DO CLIENTE (abre a janela de 24h)
  nao_lidas          int not null default 0,
  optin_em           timestamptz,                   -- quando o cliente aceitou receber mensagens (LGPD)
  optin_origem       text,                          -- "cliente iniciou conversa", "ficha assinada", ...
  optout_em          timestamptz,                   -- pediu para não receber mais: bloqueia envios
  criado_em          timestamptz not null default now(),
  unique (conta_id, wa_id)
);
alter table public.wa_conversas enable row level security;
create index if not exists wa_conversas_lista_idx   on public.wa_conversas (empresa_id, ultima_msg_em desc);
create index if not exists wa_conversas_cliente_idx on public.wa_conversas (empresa_id, cliente_id);

-- ---------------------------------------------------------------------
-- 3. Mensagens
-- ---------------------------------------------------------------------
create table if not exists public.wa_mensagens (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references public.empresas(id) on delete cascade,
  conversa_id  uuid not null references public.wa_conversas(id) on delete cascade,
  wamid        text unique,                    -- id da mensagem na Meta (evita gravar duas vezes)
  direcao      text not null check (direcao in ('entrada','saida')),
  tipo         text not null default 'text',   -- text, image, document, audio, video, sticker, location, contacts, button, interactive, template, reaction...
  texto        text,
  midia        jsonb,                          -- {id, mime, nome, caminho (Storage)}
  template     jsonb,                          -- {nome, idioma, variaveis}
  responde_a   text,                           -- wamid citado (resposta)
  status       text not null default 'recebida', -- recebida | enviando | sent | delivered | read | failed
  erro         jsonb,
  enviado_por  text,                           -- login de quem enviou (saída)
  criado_em    timestamptz not null default now(),
  status_em    timestamptz
);
alter table public.wa_mensagens enable row level security;
create index if not exists wa_mensagens_conversa_idx on public.wa_mensagens (conversa_id, criado_em);

-- ---------------------------------------------------------------------
-- 4. Modelos de mensagem aprovados pela Meta (para fora da janela de 24h)
-- ---------------------------------------------------------------------
create table if not exists public.wa_templates (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  conta_id     uuid references public.wa_contas(id) on delete cascade,
  nome         text not null,                  -- nome exato aprovado na Meta
  idioma       text not null default 'pt_BR',
  categoria    text,                           -- MARKETING | UTILITY | AUTHENTICATION
  status       text,                           -- APPROVED | PENDING | REJECTED
  corpo        text,                           -- texto com {{1}}, {{2}} para pré-visualizar
  componentes  jsonb,
  atualizado_em timestamptz not null default now(),
  unique (conta_id, nome, idioma)
);
alter table public.wa_templates enable row level security;

-- ---------------------------------------------------------------------
-- 5. Registro bruto do webhook (para investigar problemas). Só o servidor
--    lê. Apagado depois de 15 dias (LGPD: guardar só o necessário).
-- ---------------------------------------------------------------------
create table if not exists public.wa_webhook_log (
  id          bigserial primary key,
  recebido_em timestamptz not null default now(),
  payload     jsonb not null,
  erro        text
);
alter table public.wa_webhook_log enable row level security;  -- sem política = ninguém do app lê

-- ---------------------------------------------------------------------
-- 6. Funções de apoio
-- ---------------------------------------------------------------------
-- Chave do telefone: DDD + últimos 8 dígitos. Resolve o "9" extra:
-- a Meta às vezes manda 553199998888 e o cadastro tem (31) 9 9999-8888.
create or replace function public.wa_chave_fone(f text) returns text
language sql immutable as $$
  select case
    when length(d) >= 12 and left(d,2) = '55' then substr(d,3,2) || right(d,8)
    when length(d) in (10,11)                 then left(d,2) || right(d,8)
    else d end
  from (select regexp_replace(coalesce(f,''), '\D', '', 'g') as d) x
$$;

-- Acha o cliente da empresa pelo telefone (contatos[].numero ou telefones[]).
-- Se houver mais de um, prefere o contato marcado como "Celular (WhatsApp)".
create or replace function public.wa_achar_cliente(emp uuid, fone text) returns text
language sql stable security definer set search_path = public as $$
  select c.id from public.clientes c
  cross join lateral (
    select x->>'numero' as numero, coalesce(x->>'tipo','') as tipo
      from jsonb_array_elements(case when jsonb_typeof(c.data->'contatos') = 'array' then c.data->'contatos' else '[]'::jsonb end) x
    union all
    select t #>> '{}', ''
      from jsonb_array_elements(case when jsonb_typeof(c.data->'telefones') = 'array' then c.data->'telefones' else '[]'::jsonb end) t
  ) n
  where c.empresa_id = emp and public.wa_chave_fone(n.numero) = public.wa_chave_fone(fone)
  order by (n.tipo ilike '%whatsapp%') desc, c.atualizado_em desc
  limit 1
$$;

-- Texto legível de uma mensagem recebida, para a lista e a busca
create or replace function public.wa_texto_msg(m jsonb) returns text
language sql immutable as $$
  select case m->>'type'
    when 'text'        then m->'text'->>'body'
    when 'button'      then m->'button'->>'text'
    when 'interactive' then coalesce(m->'interactive'->'button_reply'->>'title', m->'interactive'->'list_reply'->>'title')
    when 'image'       then coalesce(m->'image'->>'caption', '📷 Imagem')
    when 'video'       then coalesce(m->'video'->>'caption', '🎬 Vídeo')
    when 'document'    then coalesce(m->'document'->>'caption', '📄 ' || coalesce(m->'document'->>'filename','Documento'))
    when 'audio'       then '🎤 Áudio'
    when 'sticker'     then 'Figurinha'
    when 'location'    then '📍 Localização ' || coalesce(m->'location'->>'name','')
    when 'contacts'    then '👤 Contato compartilhado'
    when 'reaction'    then 'Reagiu ' || coalesce(m->'reaction'->>'emoji','')
    else '[' || coalesce(m->>'type','mensagem') || ']' end
$$;

-- ---------------------------------------------------------------------
-- 7. Processar o que a Meta envia (chamado SÓ pelo servidor do webhook)
--    Devolve a lista de mídias a baixar: [{mensagem_id, media_id, phone_number_id, empresa_id, conversa_id, mime}]
-- ---------------------------------------------------------------------
create or replace function public.wa_processar_webhook(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ent jsonb; ch jsonb; v jsonb; m jsonb; s jsonb; ct jsonb;
  conta public.wa_contas%rowtype; conv uuid; msg uuid; nome text; txt text; quando timestamptz;
  midias jsonb := '[]'::jsonb; tipo text; ordem jsonb := '{"enviando":0,"sent":1,"delivered":2,"read":3,"failed":4}';
begin
  insert into public.wa_webhook_log (payload) values (payload);

  for ent in select * from jsonb_array_elements(coalesce(payload->'entry','[]')) loop
    for ch in select * from jsonb_array_elements(coalesce(ent->'changes','[]')) loop
      continue when ch->>'field' <> 'messages';
      v := ch->'value';
      select * into conta from public.wa_contas where phone_number_id = v->'metadata'->>'phone_number_id' and ativa;
      continue when conta.id is null;   -- número não cadastrado em nenhuma empresa: ignora

      -- Mensagens recebidas
      for m in select * from jsonb_array_elements(coalesce(v->'messages','[]')) loop
        nome := null;
        for ct in select * from jsonb_array_elements(coalesce(v->'contacts','[]')) loop
          if ct->>'wa_id' = m->>'from' then nome := ct->'profile'->>'name'; end if;
        end loop;
        txt := public.wa_texto_msg(m);
        tipo := m->>'type';
        quando := to_timestamp(coalesce((m->>'timestamp')::bigint, extract(epoch from now())::bigint));

        insert into public.wa_conversas (empresa_id, conta_id, wa_id, nome_contato, cliente_id, ultima_msg_em, ultima_msg_texto,
                                         ultima_entrada_em, nao_lidas, optin_em, optin_origem)
        values (conta.empresa_id, conta.id, m->>'from', nome, public.wa_achar_cliente(conta.empresa_id, m->>'from'),
                quando, left(txt, 200), quando, 1, quando, 'cliente iniciou conversa')
        on conflict (conta_id, wa_id) do update set
          nome_contato      = coalesce(excluded.nome_contato, wa_conversas.nome_contato),
          cliente_id        = coalesce(wa_conversas.cliente_id, excluded.cliente_id),
          ultima_msg_em     = greatest(wa_conversas.ultima_msg_em, excluded.ultima_msg_em),
          ultima_msg_texto  = excluded.ultima_msg_texto,
          ultima_entrada_em = greatest(wa_conversas.ultima_entrada_em, excluded.ultima_entrada_em),
          nao_lidas         = wa_conversas.nao_lidas + 1,
          status            = case when wa_conversas.status = 'encerrada' then 'aberta' else wa_conversas.status end
        returning id into conv;

        insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, midia, responde_a, status, criado_em)
        values (conta.empresa_id, conv, m->>'id', 'entrada', tipo, txt,
                case when tipo in ('image','video','audio','document','sticker') then
                  jsonb_build_object('id', m->tipo->>'id', 'mime', m->tipo->>'mime_type', 'nome', m->tipo->>'filename') end,
                m->'context'->>'id', 'recebida', quando)
        on conflict (wamid) do nothing
        returning id into msg;

        if msg is null then   -- a Meta reenviou a mesma mensagem: desfaz a contagem
          update public.wa_conversas set nao_lidas = greatest(nao_lidas - 1, 0) where id = conv;
          continue;
        end if;

        -- Opt-out (LGPD): cliente pediu para sair
        if tipo = 'text' and upper(trim(unaccent_simples(txt))) in ('SAIR','PARAR','STOP','CANCELAR MENSAGENS','NAO QUERO MAIS') then
          update public.wa_conversas set optout_em = now() where id = conv;
        end if;

        if tipo in ('image','video','audio','document','sticker') then
          midias := midias || jsonb_build_object('mensagem_id', msg, 'media_id', m->tipo->>'id', 'mime', m->tipo->>'mime_type',
                     'phone_number_id', conta.phone_number_id, 'empresa_id', conta.empresa_id, 'conversa_id', conv);
        end if;
      end loop;

      -- Status das mensagens enviadas (sent, delivered, read, failed)
      for s in select * from jsonb_array_elements(coalesce(v->'statuses','[]')) loop
        update public.wa_mensagens set
          status    = s->>'status',
          status_em = to_timestamp((s->>'timestamp')::bigint),
          erro      = case when s->>'status' = 'failed' then s->'errors' else erro end
        where wamid = s->>'id' and empresa_id = conta.empresa_id
          and coalesce((ordem->>(s->>'status'))::int, 0) > coalesce((ordem->>status)::int, -1);
      end loop;
    end loop;
  end loop;
  return midias;
end $$;

-- Tira acentos sem depender da extensão unaccent
create or replace function public.unaccent_simples(t text) returns text language sql immutable as $$
  select translate(coalesce(t,''), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')
$$;

-- Mídia baixada e guardada no Storage (chamado pelo servidor)
create or replace function public.wa_midia_salva(p_mensagem uuid, p_caminho text) returns void
language sql security definer set search_path = public as $$
  update public.wa_mensagens set midia = coalesce(midia,'{}'::jsonb) || jsonb_build_object('caminho', p_caminho) where id = p_mensagem
$$;

-- ---------------------------------------------------------------------
-- 8. Envio: o usuário logado pede, o banco confere as regras
-- ---------------------------------------------------------------------
create or replace function public.wa_janela_aberta(c public.wa_conversas) returns boolean
language sql stable as $$ select c.ultima_entrada_em is not null and c.ultima_entrada_em > now() - interval '24 hours' $$;

-- Quem pode ver/usar a conversa: atendimento + (master, sem dono, dono, ou vê o cliente)
create or replace function public.wa_ve_conversa(c public.wa_conversas) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.meu_usuario();
begin
  if u is null or c.empresa_id <> (u->>'_empresa')::uuid then return false; end if;
  if not public.pode('atendimento','ver') then return false; end if;
  if coalesce((u->>'master')::boolean,false) or coalesce((u->>'todasLojas')::boolean,false)
     or coalesce((u->>'todosClientes')::boolean,false) then return true; end if;
  return c.atendente is null or c.atendente = u->>'login'
      or (c.cliente_id is not null and public.ve_cliente(c.cliente_id));
end $$;

-- Prepara o envio. p_tipo: 'text' (precisa da janela de 24h) ou 'template' (sempre).
-- Para começar conversa nova pela ficha do cliente: passe p_conversa null + p_conta + p_telefone + p_cliente.
create or replace function public.wa_preparar_envio(
  p_conversa uuid, p_tipo text, p_texto text default null, p_template jsonb default null,
  p_conta uuid default null, p_telefone text default null, p_cliente text default null, p_responde_a text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); c public.wa_conversas%rowtype; ct public.wa_contas%rowtype; msg uuid; para text;
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not public.pode('atendimento','criar') then raise exception 'Seu grupo de acesso não permite enviar mensagens.'; end if;
  if p_tipo not in ('text','template') then raise exception 'Tipo de envio inválido.'; end if;

  if p_conversa is null then
    if p_tipo <> 'template' then raise exception 'Para iniciar uma conversa, a Meta exige um modelo aprovado.'; end if;
    select * into ct from public.wa_contas where id = p_conta and empresa_id = (u->>'_empresa')::uuid and ativa;
    if ct.id is null then raise exception 'Número de WhatsApp da empresa não encontrado.'; end if;
    para := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g');
    if length(para) in (10,11) then para := '55' || para; end if;
    if length(para) < 12 then raise exception 'Telefone inválido.'; end if;
    if p_cliente is not null and not public.ve_cliente(p_cliente) then raise exception 'Você não tem acesso a este cliente.'; end if;
    insert into public.wa_conversas (empresa_id, conta_id, wa_id, cliente_id, atendente)
    values (ct.empresa_id, ct.id, para, p_cliente, u->>'login')
    on conflict (conta_id, wa_id) do update set cliente_id = coalesce(wa_conversas.cliente_id, excluded.cliente_id)
    returning * into c;
  else
    select * into c from public.wa_conversas where id = p_conversa;
    select * into ct from public.wa_contas where id = c.conta_id;
  end if;

  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if not ct.ativa then raise exception 'Este número de WhatsApp está desativado.'; end if;
  if c.optout_em is not null then raise exception 'O cliente pediu para não receber mensagens (opt-out). Envio bloqueado.'; end if;
  if p_tipo = 'text' and not public.wa_janela_aberta(c) then
    raise exception 'Passaram 24h desde a última mensagem do cliente. Use um modelo aprovado para retomar a conversa.';
  end if;
  if p_tipo = 'text' and coalesce(trim(p_texto),'') = '' then raise exception 'Mensagem vazia.'; end if;
  if p_tipo = 'template' and coalesce(p_template->>'nome','') = '' then raise exception 'Escolha o modelo.'; end if;

  insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, template, responde_a, status, enviado_por)
  values (c.empresa_id, c.id, 'saida', p_tipo, coalesce(p_texto, '[modelo] ' || (p_template->>'nome')), p_template, p_responde_a,
          'enviando', u->>'login')
  returning id into msg;

  update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(coalesce(p_texto, '[modelo] ' || (p_template->>'nome')), 200),
         atendente = coalesce(atendente, u->>'login'), status = case when status = 'encerrada' then 'aberta' else status end
   where id = c.id;

  return jsonb_build_object('mensagem_id', msg, 'conversa_id', c.id, 'phone_number_id', ct.phone_number_id, 'para', c.wa_id);
end $$;

-- Resultado do envio (chamado pelo servidor depois de falar com a Meta)
create or replace function public.wa_confirmar_envio(p_mensagem uuid, p_wamid text, p_erro jsonb default null) returns void
language sql security definer set search_path = public as $$
  update public.wa_mensagens set wamid = p_wamid, status = case when p_erro is null then 'sent' else 'failed' end,
         erro = p_erro, status_em = now()
   where id = p_mensagem and status = 'enviando'
$$;

-- Marcar conversa como lida
create or replace function public.wa_marcar_lida(p_conversa uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  update public.wa_conversas set nao_lidas = 0 where id = p_conversa;
end $$;

-- ---------------------------------------------------------------------
-- 9. Token da Meta no cofre (Vault). Só o master grava; só o servidor lê.
-- ---------------------------------------------------------------------
create or replace function public.wa_salvar_token(p_conta uuid, p_token text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare ct public.wa_contas%rowtype; sid uuid;
begin
  select * into ct from public.wa_contas where id = p_conta;
  if ct.id is null or ct.empresa_id <> public.minha_empresa() or not public.sou_master() then
    raise exception 'Somente o master da empresa pode gravar o token.'; end if;
  if ct.token_secret_id is not null then
    perform vault.update_secret(ct.token_secret_id, p_token);
  else
    sid := vault.create_secret(p_token, 'wa_token_' || ct.id::text, 'Token WhatsApp Cloud API');
    update public.wa_contas set token_secret_id = sid where id = ct.id;
  end if;
end $$;

create or replace function public.wa_token(p_phone_number_id text) returns text
language sql stable security definer set search_path = public, vault as $$
  select s.decrypted_secret from public.wa_contas c join vault.decrypted_secrets s on s.id = c.token_secret_id
   where c.phone_number_id = p_phone_number_id and c.ativa
$$;

-- ---------------------------------------------------------------------
-- 10. Regras de acesso (RLS)
-- ---------------------------------------------------------------------
drop policy if exists ver on public.wa_contas;
create policy ver on public.wa_contas for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_contas;
create policy gerir on public.wa_contas for all to authenticated
  using (empresa_id = public.minha_empresa() and public.sou_master())
  with check (empresa_id = public.minha_empresa() and public.sou_master());

drop policy if exists ver on public.wa_conversas;
create policy ver on public.wa_conversas for select to authenticated using (public.wa_ve_conversa(wa_conversas));
drop policy if exists editar on public.wa_conversas;   -- atribuir atendente, ligar cliente/proposta, encerrar, etiquetas
create policy editar on public.wa_conversas for update to authenticated
  using (public.wa_ve_conversa(wa_conversas) and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa());

drop policy if exists ver on public.wa_mensagens;
create policy ver on public.wa_mensagens for select to authenticated using (
  empresa_id = public.minha_empresa()
  and exists (select 1 from public.wa_conversas c where c.id = conversa_id and public.wa_ve_conversa(c)));

drop policy if exists ver on public.wa_templates;
create policy ver on public.wa_templates for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_templates;
create policy gerir on public.wa_templates for all to authenticated
  using (empresa_id = public.minha_empresa() and public.sou_master())
  with check (empresa_id = public.minha_empresa() and public.sou_master());

-- O app só muda o que as regras permitem; mensagens entram só pelas funções.
revoke all on public.wa_contas, public.wa_conversas, public.wa_mensagens, public.wa_templates, public.wa_webhook_log from authenticated;
grant select, insert, update, delete on public.wa_contas, public.wa_templates to authenticated;
grant select on public.wa_mensagens to authenticated;
grant select, update (atendente, cliente_id, proposta_id, status, etiquetas, optin_em, optin_origem, optout_em) on public.wa_conversas to authenticated;
-- token_secret_id não aparece para a tela
revoke select on public.wa_contas from authenticated;
grant select (id, empresa_id, nome, phone_number_id, waba_id, numero_exibicao, ativa, criado_em) on public.wa_contas to authenticated;

revoke execute on function public.wa_processar_webhook(jsonb), public.wa_midia_salva(uuid,text), public.wa_confirmar_envio(uuid,text,jsonb),
                           public.wa_token(text), public.wa_achar_cliente(uuid,text) from public, anon, authenticated;
grant execute on function public.wa_preparar_envio(uuid,text,text,jsonb,uuid,text,text,text), public.wa_marcar_lida(uuid),
                          public.wa_salvar_token(uuid,text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.wa_processar_webhook(jsonb), public.wa_midia_salva(uuid,text),
                              public.wa_confirmar_envio(uuid,text,jsonb), public.wa_token(text) to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 11. Arquivos recebidos (fotos de documento, contracheque...) no Storage,
--     pasta = id da empresa. Bucket privado; a tela usa link temporário.
-- ---------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('whatsapp', 'whatsapp', false) on conflict (id) do nothing;
    execute 'drop policy if exists wa_ver_midia on storage.objects';
    execute $p$create policy wa_ver_midia on storage.objects for select to authenticated
             using (bucket_id = 'whatsapp' and (storage.foldername(name))[1] = public.minha_empresa()::text
                    and public.pode('atendimento','ver'))$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 12. Tempo real (a tela atualiza sozinha) e limpeza do log (LGPD)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['wa_conversas','wa_mensagens'] loop
      begin execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null; end;
    end loop;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('wa_limpar_log', '30 3 * * *', $c$delete from public.wa_webhook_log where recebido_em < now() - interval '15 days'$c$);
  end if;
end $$;
