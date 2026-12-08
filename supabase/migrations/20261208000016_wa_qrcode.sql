-- WhatsApp por QR Code (Evolution API num servidor próprio). Pode rodar mais de uma vez.
-- O número por QR entra em wa_contas com tipo 'qr' e phone_number_id 'qr:<instância>', e reaproveita
-- a tela, as regras e o processamento de mensagens do número oficial.

alter table public.wa_contas add column if not exists tipo text not null default 'meta';
alter table public.wa_contas add column if not exists qr_status text;          -- open | connecting | close
alter table public.wa_contas add column if not exists qr_atualizado_em timestamptz;
alter table public.wa_config add column if not exists evolution_url text;     -- ex.: https://1-2-3-4.sslip.io
alter table public.wa_config add column if not exists evolution_secret_id uuid; -- chave do servidor no Vault

-- No número por QR não existe a janela de 24 horas da Meta
create or replace function public.wa_janela_aberta(c public.wa_conversas) returns boolean
language sql stable security definer set search_path = public as $$
  select (c.ultima_entrada_em is not null and c.ultima_entrada_em > now() - interval '24 hours')
      or exists (select 1 from public.wa_contas k where k.id = c.conta_id and k.tipo = 'qr')
$$;

-- Endereço, chave do servidor e senha dos avisos (só as Edge Functions leem)
create or replace function public.wa_evolution(p_empresa uuid) returns jsonb
language sql stable security definer set search_path = public, vault as $$
  select jsonb_build_object(
    'url', (select rtrim(evolution_url, '/') from public.wa_config where empresa_id = p_empresa),
    'chave', (select decrypted_secret from vault.decrypted_secrets where name = 'evolution_chave_' || p_empresa::text),
    'webhook', (select decrypted_secret from vault.decrypted_secrets where name = 'evolution_webhook'))
$$;
revoke all on function public.wa_evolution(uuid) from public, anon, authenticated;
grant execute on function public.wa_evolution(uuid) to service_role;

-- O master grava o endereço e a chave do servidor pela tela (a chave vai para o Vault)
create or replace function public.wa_evolution_definir(p_url text, p_chave text default null) returns void
language plpgsql security definer set search_path = public, vault as $$
declare emp uuid := public.minha_empresa(); u text := rtrim(trim(coalesce(p_url,'')), '/'); sid uuid;
begin
  if not public.sou_master() then raise exception 'Somente o master pode configurar.'; end if;
  if u <> '' and u !~ '^https://[a-z0-9.-]+$' then raise exception 'Endereço inválido. Use algo como https://1-2-3-4.sslip.io'; end if;
  insert into public.wa_config (empresa_id, evolution_url) values (emp, nullif(u,''))
  on conflict (empresa_id) do update set evolution_url = nullif(u,''), atualizado_em = now();
  if coalesce(trim(p_chave),'') <> '' then
    select evolution_secret_id into sid from public.wa_config where empresa_id = emp;
    if sid is null then
      sid := vault.create_secret(trim(p_chave), 'evolution_chave_' || emp::text, 'Chave da Evolution API (WhatsApp por QR)');
      update public.wa_config set evolution_secret_id = sid where empresa_id = emp;
    else
      perform vault.update_secret(sid, trim(p_chave));
    end if;
  end if;
end $$;
revoke all on function public.wa_evolution_definir(text,text) from public, anon;
grant execute on function public.wa_evolution_definir(text,text) to authenticated;

-- Só o master muda o servidor do QR Code (a tela de Ajustes grava wa_config inteiro e não pode trocar isso)
create or replace function public.wa_config_protege_evolution() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') or public.sou_master() then return new; end if;
  if tg_op = 'INSERT' then new.evolution_url := null; new.evolution_secret_id := null;
  else new.evolution_url := old.evolution_url; new.evolution_secret_id := old.evolution_secret_id; end if;
  return new;
end $$;
drop trigger if exists wa_config_protege_evolution on public.wa_config;
create trigger wa_config_protege_evolution before insert or update on public.wa_config
  for each row execute function public.wa_config_protege_evolution();

-- Situação da conexão (chamado pela Edge Function)
create or replace function public.wa_qr_status(p_phone_number_id text, p_status text, p_numero text default null) returns void
language sql security definer set search_path = public as $$
  update public.wa_contas set qr_status = p_status, qr_atualizado_em = now(),
         numero_exibicao = coalesce(nullif(p_numero,''), numero_exibicao)
   where phone_number_id = p_phone_number_id
$$;
revoke all on function public.wa_qr_status(text,text,text) from public, anon, authenticated;
grant execute on function public.wa_qr_status(text,text,text) to service_role;

-- Senha que a Evolution manda junto com cada aviso (gerada aqui, nunca sai do banco a não ser para as funções)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'evolution_webhook') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'evolution_webhook', 'Senha dos avisos da Evolution API');
  end if;
end $$;

-- Número por QR Code pode começar conversa com texto livre (sem modelo da Meta)
create or replace function public.wa_preparar_envio(p_conversa uuid, p_tipo text, p_texto text default null, p_template jsonb default null,
  p_conta uuid default null, p_telefone text default null, p_cliente text default null, p_responde_a text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); c public.wa_conversas%rowtype; ct public.wa_contas%rowtype; msg uuid; para text;
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not public.pode('atendimento','criar') then raise exception 'Seu grupo de acesso não permite enviar mensagens.'; end if;
  if p_tipo not in ('text','template') then raise exception 'Tipo de envio inválido.'; end if;

  if p_conversa is null then
    if p_tipo <> 'template' and not exists (select 1 from public.wa_contas k where k.id = p_conta and k.tipo = 'qr') then
      raise exception 'Para iniciar uma conversa, a Meta exige um modelo aprovado.'; end if;
    select * into ct from public.wa_contas where id = p_conta and empresa_id = (u->>'_empresa')::uuid and ativa;
    if ct.id is null then raise exception 'Número de WhatsApp da empresa não encontrado.'; end if;
    para := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g');
    if length(para) in (10,11) then para := '55' || para; end if;
    if length(para) < 12 then raise exception 'Telefone inválido.'; end if;
    if p_cliente is not null and not public.ve_cliente(p_cliente) then raise exception 'Você não tem acesso a este cliente.'; end if;
    para := coalesce((select c2.wa_id from public.wa_conversas c2 where c2.conta_id = ct.id
                       and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(para)
                     order by c2.ultima_msg_em desc nulls last limit 1), para);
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
  if c.bloqueado_em is not null then raise exception 'Contato bloqueado. Desbloqueie para enviar.'; end if;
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

grant select (tipo, qr_status, qr_atualizado_em) on public.wa_contas to authenticated;
