-- =====================================================================
-- Wisecred CRM — Conversas: funções que faltavam em relação ao Megazap
-- (07/12/2026). Rodar DEPOIS de 20261205000012. Pode rodar mais de uma vez.
--  * wa_config: horário de funcionamento, mensagem fora do horário, nome do
--    atendente nas mensagens, distribuição automática, triagem por menu,
--    horário de acesso por usuário, robô de IA (desligado por padrão).
--  * Bloquear contato com motivo; protocolo por atendimento; origem (anúncio).
--  * Departamentos, status online (presença), distribuição automática.
--  * Reações e contatos compartilhados guardados por inteiro.
--  * Tarefas, recados (chat interno), pastas de arquivos, modelos ativos.
--  * Histórico de etapa e qualificação; relatório extra.
-- =====================================================================

-- ---------- configuração por empresa ----------
create table if not exists public.wa_config (
  empresa_id        uuid primary key default public.minha_empresa() references public.empresas(id) on delete cascade,
  -- dia da semana (0 = domingo) -> lista de faixas ["08:00","18:00"]
  horario           jsonb not null default '{"1":[["08:00","18:00"]],"2":[["08:00","18:00"]],"3":[["08:00","18:00"]],"4":[["08:00","18:00"]],"5":[["08:00","18:00"]]}',
  fora_ativo        boolean not null default false,
  fora_msg          text,
  fora_intervalo_h  int not null default 12,
  assinar           boolean not null default false,   -- manda "*Nome:*" antes do texto
  distribuir        boolean not null default false,   -- conversa nova cai para quem está online
  triagem_ativa     boolean not null default false,   -- menu de departamentos antes do atendente
  triagem_msg       text,
  acesso            jsonb not null default '{}',      -- login -> horário próprio de acesso
  ia_auto           boolean not null default false,   -- robô de IA responde fila sem atendente
  ia_instrucoes     text,
  ia_max_respostas  int not null default 6,
  atualizado_em     timestamptz not null default now()
);
alter table public.wa_config enable row level security;
drop policy if exists ver on public.wa_config;
create policy ver on public.wa_config for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_config;
create policy gerir on public.wa_config for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'));
grant select, insert, update on public.wa_config to authenticated;

-- Está dentro do horário de funcionamento? (horário de Brasília)
create or replace function public.wa_no_horario(h jsonb, t timestamptz default now()) returns boolean
language sql stable as $$
  select coalesce(bool_or((t at time zone 'America/Sao_Paulo')::time >= (f->>0)::time
                      and (t at time zone 'America/Sao_Paulo')::time <  (f->>1)::time), false)
    from jsonb_array_elements(coalesce(h -> extract(dow from t at time zone 'America/Sao_Paulo')::int::text, '[]')) f
$$;

-- ---------- conversas: bloqueio, protocolo, departamento, origem, cartão do funil ----------
alter table public.wa_conversas add column if not exists bloqueado_em     timestamptz;
alter table public.wa_conversas add column if not exists bloqueio_motivo  text;
alter table public.wa_conversas add column if not exists bloqueado_por    text;
alter table public.wa_conversas add column if not exists protocolo        text;
alter table public.wa_conversas add column if not exists departamento_id  uuid;
alter table public.wa_conversas add column if not exists origem           jsonb;
alter table public.wa_conversas add column if not exists obs              text;
alter table public.wa_conversas add column if not exists produtos         jsonb not null default '[]';
alter table public.wa_conversas add column if not exists valor_recorrente numeric;
alter table public.wa_conversas add column if not exists fora_avisado_em  timestamptz;
alter table public.wa_conversas add column if not exists triagem_em       timestamptz;
alter table public.wa_conversas add column if not exists ia_respostas     int not null default 0;
alter table public.wa_conversas add column if not exists aberta_em        timestamptz;

create sequence if not exists public.wa_protocolo_seq;
-- Protocolo novo a cada atendimento (conversa nova ou reaberta)
create or replace function public.wa_conversa_protocolo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or (old.status = 'encerrada' and new.status <> 'encerrada') then
    new.protocolo := to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDD') || lpad((nextval('public.wa_protocolo_seq') % 100000)::text, 5, '0');
    new.aberta_em := now();
    new.fora_avisado_em := null; new.triagem_em := null; new.ia_respostas := 0;
    if tg_op = 'UPDATE' then new.departamento_id := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists wa_conversa_protocolo on public.wa_conversas;
create trigger wa_conversa_protocolo before insert or update of status on public.wa_conversas
  for each row execute function public.wa_conversa_protocolo();
update public.wa_conversas set protocolo = to_char(criado_em at time zone 'America/Sao_Paulo', 'YYYYMMDD') || lpad((nextval('public.wa_protocolo_seq') % 100000)::text, 5, '0'),
       aberta_em = coalesce(aberta_em, criado_em)
 where protocolo is null;

-- Histórico do funil: quem mudou etapa ou qualificação, e quando
create or replace function public.wa_conversa_etapa() returns trigger
language plpgsql security definer set search_path = public as $$
declare quem text := public.meu_usuario()->>'login'; de text; para text;
begin
  if new.etapa_id is distinct from old.etapa_id then
    if new.etapa_id is not null and not exists (select 1 from public.wa_funil_etapas e where e.id = new.etapa_id and e.empresa_id = new.empresa_id) then
      raise exception 'Etapa inválida.';
    end if;
    new.etapa_desde := now();
    select nome into de from public.wa_funil_etapas where id = old.etapa_id;
    select nome into para from public.wa_funil_etapas where id = new.etapa_id;
    insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
    values (new.empresa_id, new.id, 'evento', 'Etapa: ' || coalesce(de, 'primeira') || ' → ' || coalesce(para, 'primeira'), quem);
  end if;
  if new.qualificacao is distinct from old.qualificacao then
    insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
    values (new.empresa_id, new.id, 'evento', 'Qualificação: ' || coalesce(old.qualificacao, 'aguardando') || ' → ' || coalesce(new.qualificacao, 'aguardando'), quem);
  end if;
  return new;
end $$;
drop trigger if exists wa_conversa_etapa on public.wa_conversas;
create trigger wa_conversa_etapa before update of etapa_id, qualificacao on public.wa_conversas
  for each row execute function public.wa_conversa_etapa();

-- Bloquear / desbloquear contato
create or replace function public.wa_bloquear(p_conversa uuid, p_motivo text, p_bloquear boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; eu text := public.meu_usuario()->>'login';
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if not public.pode('atendimento','editar') and coalesce(c.atendente,'') <> eu then raise exception 'Sem permissão para bloquear.'; end if;
  if p_bloquear then
    if coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo do bloqueio.'; end if;
    update public.wa_conversas set bloqueado_em = now(), bloqueio_motivo = trim(p_motivo), bloqueado_por = eu,
           status = 'encerrada', nao_lidas = 0, encerrada_em = now(), encerrada_por = eu, motivo_encerramento = 'Contato bloqueado'
     where id = p_conversa;
    insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor) values (c.empresa_id, c.id, 'evento', 'Contato bloqueado: ' || trim(p_motivo), eu);
  else
    update public.wa_conversas set bloqueado_em = null, bloqueio_motivo = null, bloqueado_por = null where id = p_conversa;
    insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor) values (c.empresa_id, c.id, 'evento', 'Contato desbloqueado', eu);
  end if;
end $$;

-- Cartão do funil: observações, produtos e valor recorrente (quem pode editar a conversa)
create or replace function public.wa_cartao(p_conversa uuid, p_obs text, p_produtos jsonb, p_valor_recorrente numeric) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) or not public.pode('atendimento','ver') then raise exception 'Conversa não encontrada.'; end if;
  update public.wa_conversas set obs = p_obs, produtos = coalesce(p_produtos, '[]'), valor_recorrente = p_valor_recorrente where id = p_conversa;
end $$;

-- ---------- departamentos ----------
create table if not exists public.wa_departamentos (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  nome        text not null,
  cor         text not null default '#0B7F66',
  ordem       int not null default 0,
  membros     text[] not null default '{}',
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);
alter table public.wa_departamentos enable row level security;
drop policy if exists ver on public.wa_departamentos;
create policy ver on public.wa_departamentos for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_departamentos;
create policy gerir on public.wa_departamentos for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'));
grant select, insert, update, delete on public.wa_departamentos to authenticated;

create or replace function public.wa_mudar_departamento(p_conversa uuid, p_dep uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; n text;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if p_dep is not null then
    select nome into n from public.wa_departamentos where id = p_dep and empresa_id = c.empresa_id;
    if n is null then raise exception 'Departamento não encontrado.'; end if;
  end if;
  update public.wa_conversas set departamento_id = p_dep where id = p_conversa;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'evento', 'Departamento: ' || coalesce(n, 'nenhum'), public.meu_usuario()->>'login');
end $$;

-- ---------- status online ----------
create table if not exists public.wa_presenca (
  empresa_id uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  login      text not null,
  status     text not null default 'online' check (status in ('online','ausente','offline')),
  visto_em   timestamptz not null default now(),
  primary key (empresa_id, login)
);
alter table public.wa_presenca enable row level security;
drop policy if exists ver on public.wa_presenca;
create policy ver on public.wa_presenca for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
grant select on public.wa_presenca to authenticated;

create or replace function public.wa_presenca_marcar(p_status text default null) returns void
language plpgsql security definer set search_path = public as $$
declare eu text := public.meu_usuario()->>'login'; emp uuid := public.minha_empresa();
begin
  if eu is null or not public.pode('atendimento','ver') then return; end if;
  insert into public.wa_presenca (empresa_id, login, status, visto_em) values (emp, eu, coalesce(p_status,'online'), now())
  on conflict (empresa_id, login) do update set visto_em = now(), status = coalesce(p_status, wa_presenca.status);
end $$;

create or replace function public.wa_online(emp uuid, lg text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wa_presenca p where p.empresa_id = emp and p.login = lg and p.status = 'online' and p.visto_em > now() - interval '3 minutes')
$$;

-- Escolhe o atendente online com menos conversas abertas (no departamento, se houver)
create or replace function public.wa_escolher_atendente(emp uuid, dep uuid) returns text
language sql stable security definer set search_path = public as $$
  select p.login from public.wa_presenca p
   where p.empresa_id = emp and p.status = 'online' and p.visto_em > now() - interval '3 minutes'
     and (dep is null or p.login = any (coalesce((select d.membros from public.wa_departamentos d where d.id = dep), '{}')))
   order by (select count(*) from public.wa_conversas c where c.empresa_id = emp and c.atendente = p.login and c.status <> 'encerrada'),
            (select max(c.aberta_em) from public.wa_conversas c where c.empresa_id = emp and c.atendente = p.login) nulls first
   limit 1
$$;

-- ---------- mensagens automáticas (fora do horário, triagem, robô) ----------
-- Registra a mensagem que a Edge Function do webhook mandou sozinha
create or replace function public.wa_registrar_auto(p_conversa uuid, p_texto text, p_wamid text, p_erro jsonb, p_autor text default 'sistema') returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null then return; end if;
  insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, status, erro, enviado_por)
  values (c.empresa_id, c.id, p_wamid, 'saida', 'text', p_texto, case when p_erro is null then 'sent' else 'failed' end, p_erro, p_autor);
  update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(p_texto, 200),
         ia_respostas = ia_respostas + case when p_autor = 'robo' then 1 else 0 end
   where id = c.id;
end $$;
revoke all on function public.wa_registrar_auto(uuid,text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.wa_registrar_auto(uuid,text,text,jsonb,text) to service_role;

create or replace function public.wa_equipe_de(emp uuid) returns table(login text, nome text)
language sql stable security definer set search_path = public as $$
  select u.login, coalesce(nullif(u.data->>'nome',''), nullif(u.data->>'vendedor',''), split_part(u.login,'@',1))
    from public.usuarios u where u.empresa_id = emp and coalesce(u.login,'') <> ''
$$;
revoke all on function public.wa_equipe_de(uuid) from public, anon, authenticated;

create or replace function public.wa_variaveis(t text, c public.wa_conversas) returns text
language sql stable security definer set search_path = public as $$
  select replace(replace(replace(replace(coalesce(t,''),
    '{nome}', coalesce(split_part(c.nome_contato,' ',1), '')),
    '{protocolo}', coalesce(c.protocolo, '')),
    '{empresa}', coalesce((select e.nome from public.empresas e where e.id = c.empresa_id), '')),
    '{atendente}', coalesce((select x.nome from public.wa_equipe_de(c.empresa_id) x where x.login = c.atendente), ''))
$$;


-- ---------- webhook: reações, contatos, origem, bloqueio, automações ----------
create or replace function public.wa_processar_webhook(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ent jsonb; ch jsonb; v jsonb; m jsonb; s jsonb; ct jsonb;
  conta public.wa_contas%rowtype; conv uuid; msg uuid; nome text; txt text; quando timestamptz; fone_conv text;
  midias jsonb := '[]'::jsonb; tipo text; ordem jsonb := '{"enviando":0,"sent":1,"delivered":2,"read":3,"failed":4}';
  cfg public.wa_config%rowtype; c public.wa_conversas%rowtype; deps jsonb; n int; quem text; menu text; dep_nome text;
begin
  insert into public.wa_webhook_log (payload) values (payload);

  for ent in select * from jsonb_array_elements(coalesce(payload->'entry','[]')) loop
    for ch in select * from jsonb_array_elements(coalesce(ent->'changes','[]')) loop
      continue when ch->>'field' <> 'messages';
      v := ch->'value';
      select * into conta from public.wa_contas where phone_number_id = v->'metadata'->>'phone_number_id' and ativa;
      continue when conta.id is null;   -- número não cadastrado em nenhuma empresa: ignora
      select * into cfg from public.wa_config where empresa_id = conta.empresa_id;

      for m in select * from jsonb_array_elements(coalesce(v->'messages','[]')) loop
        nome := null;
        for ct in select * from jsonb_array_elements(coalesce(v->'contacts','[]')) loop
          if ct->>'wa_id' = m->>'from' then nome := ct->'profile'->>'name'; end if;
        end loop;
        txt := public.wa_texto_msg(m);
        tipo := m->>'type';
        quando := to_timestamp(coalesce((m->>'timestamp')::bigint, extract(epoch from now())::bigint));

        select c2.wa_id into fone_conv from public.wa_conversas c2
         where c2.conta_id = conta.id and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(m->>'from')
         order by (c2.wa_id = m->>'from') desc, c2.ultima_msg_em desc nulls last limit 1;

        if tipo = 'reaction' then
          -- Reação não abre atendimento nem conta como não lida
          select id into conv from public.wa_conversas where conta_id = conta.id and wa_id = coalesce(fone_conv, m->>'from');
          continue when conv is null;
          if coalesce(m->'reaction'->>'emoji','') = '' then
            delete from public.wa_mensagens wm where wm.conversa_id = conv and wm.tipo = 'reaction' and wm.direcao = 'entrada' and wm.responde_a = m->'reaction'->>'message_id';
          else
            delete from public.wa_mensagens wm where wm.conversa_id = conv and wm.tipo = 'reaction' and wm.direcao = 'entrada' and wm.responde_a = m->'reaction'->>'message_id';
            insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, responde_a, status, criado_em)
            values (conta.empresa_id, conv, m->>'id', 'entrada', 'reaction', m->'reaction'->>'emoji', m->'reaction'->>'message_id', 'recebida', quando)
            on conflict (wamid) do nothing;
          end if;
          continue;
        end if;

        insert into public.wa_conversas (empresa_id, conta_id, wa_id, nome_contato, cliente_id, ultima_msg_em, ultima_msg_texto,
                                         ultima_entrada_em, nao_lidas, optin_em, optin_origem, origem)
        values (conta.empresa_id, conta.id, coalesce(fone_conv, m->>'from'), nome, public.wa_achar_cliente(conta.empresa_id, m->>'from'),
                quando, left(txt, 200), quando, 1, quando, case when m ? 'referral' then 'anúncio' else 'cliente iniciou conversa' end, m->'referral')
        on conflict (conta_id, wa_id) do update set
          wa_id             = m->>'from',
          nome_contato      = coalesce(excluded.nome_contato, wa_conversas.nome_contato),
          cliente_id        = coalesce(wa_conversas.cliente_id, excluded.cliente_id),
          origem            = coalesce(excluded.origem, wa_conversas.origem),
          ultima_msg_em     = greatest(wa_conversas.ultima_msg_em, excluded.ultima_msg_em),
          ultima_msg_texto  = excluded.ultima_msg_texto,
          ultima_entrada_em = greatest(wa_conversas.ultima_entrada_em, excluded.ultima_entrada_em),
          nao_lidas         = case when wa_conversas.bloqueado_em is not null then 0 else wa_conversas.nao_lidas + 1 end,
          status            = case when wa_conversas.status = 'encerrada' and wa_conversas.bloqueado_em is null then 'aberta' else wa_conversas.status end
        returning id into conv;

        insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, midia, responde_a, status, criado_em)
        values (conta.empresa_id, conv, m->>'id', 'entrada', tipo, txt,
                case when tipo in ('image','video','audio','document','sticker') then
                       jsonb_build_object('id', m->tipo->>'id', 'mime', m->tipo->>'mime_type', 'nome', m->tipo->>'filename')
                     when tipo = 'contacts' then jsonb_build_object('contatos', m->'contacts')
                     when tipo = 'location' then m->'location'
                     when m ? 'referral' then jsonb_build_object('referral', m->'referral') end,
                m->'context'->>'id', 'recebida', quando)
        on conflict (wamid) do nothing
        returning id into msg;

        if msg is null then
          update public.wa_conversas set nao_lidas = greatest(nao_lidas - 1, 0) where id = conv and bloqueado_em is null;
          continue;
        end if;

        if tipo = 'text' and upper(trim(unaccent_simples(txt))) in ('SAIR','PARAR','STOP','CANCELAR MENSAGENS','NAO QUERO MAIS') then
          update public.wa_conversas set optout_em = now() where id = conv;
        end if;

        if tipo in ('image','video','audio','document','sticker') then
          midias := midias || jsonb_build_object('mensagem_id', msg, 'media_id', m->tipo->>'id', 'mime', m->tipo->>'mime_type',
                     'phone_number_id', conta.phone_number_id, 'empresa_id', conta.empresa_id, 'conversa_id', conv);
        end if;

        -- ---------- automações ----------
        select * into c from public.wa_conversas where id = conv;
        continue when c.bloqueado_em is not null or c.optout_em is not null or cfg.empresa_id is null;

        -- Fora do horário: avisa uma vez a cada X horas
        if cfg.fora_ativo and coalesce(trim(cfg.fora_msg),'') <> '' and not public.wa_no_horario(cfg.horario, now())
           and (c.fora_avisado_em is null or c.fora_avisado_em < now() - make_interval(hours => greatest(cfg.fora_intervalo_h,1))) then
          update public.wa_conversas set fora_avisado_em = now() where id = conv;
          midias := midias || jsonb_build_object('auto', true, 'conversa_id', conv, 'phone_number_id', conta.phone_number_id,
                     'para', c.wa_id, 'texto', public.wa_variaveis(cfg.fora_msg, c));
        end if;

        -- Triagem: menu de departamentos para quem ainda não tem atendente
        if cfg.triagem_ativa and c.atendente is null and c.departamento_id is null then
          select jsonb_agg(jsonb_build_object('id', d.id, 'nome', d.nome) order by d.ordem, d.nome) into deps
            from public.wa_departamentos d where d.empresa_id = conta.empresa_id and d.ativo;
          if jsonb_array_length(coalesce(deps,'[]')) > 0 then
            n := case when tipo = 'text' and trim(txt) ~ '^\d{1,2}$' then trim(txt)::int
                      when tipo = 'interactive' then (select (i + 1)::int from jsonb_array_elements(deps) with ordinality e(d, i)
                                                       where d->>'nome' = txt limit 1) end;
            if c.triagem_em is not null and n between 1 and jsonb_array_length(deps) then
              update public.wa_conversas set departamento_id = (deps->(n-1)->>'id')::uuid where id = conv returning * into c;
              dep_nome := deps->(n-1)->>'nome';
              insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor) values (c.empresa_id, conv, 'evento', 'Cliente escolheu: ' || dep_nome, null);
            elsif c.triagem_em is null or c.triagem_em < now() - interval '12 hours' then
              update public.wa_conversas set triagem_em = now() where id = conv;
              select string_agg((i)::text || ' - ' || (d->>'nome'), E'\n' order by i) into menu from jsonb_array_elements(deps) with ordinality e(d, i);
              midias := midias || jsonb_build_object('auto', true, 'conversa_id', conv, 'phone_number_id', conta.phone_number_id, 'para', c.wa_id,
                         'texto', public.wa_variaveis(coalesce(nullif(trim(cfg.triagem_msg),''), 'Olá {nome}! Para agilizar, responda com o número do assunto:'), c) || E'\n\n' || menu);
              continue;   -- espera a escolha antes de distribuir
            else
              continue;   -- respondeu algo que não é opção: espera
            end if;
          end if;
        end if;

        -- Distribuição automática para quem está online
        if cfg.distribuir and c.atendente is null then
          quem := public.wa_escolher_atendente(conta.empresa_id, c.departamento_id);
          if quem is not null then
            update public.wa_conversas set atendente = quem where id = conv;
            insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
            values (c.empresa_id, conv, 'evento', 'Distribuída automaticamente para ' || coalesce((select x.nome from public.wa_equipe_de(c.empresa_id) x where x.login = quem), quem), null);
            c.atendente := quem;
          end if;
        end if;

        -- Robô de IA: responde enquanto ninguém assumiu (a Edge Function chama a IA)
        if cfg.ia_auto and c.atendente is null and c.ia_respostas < cfg.ia_max_respostas and tipo in ('text','interactive','button') then
          midias := midias || jsonb_build_object('robo', true, 'conversa_id', conv, 'phone_number_id', conta.phone_number_id, 'para', c.wa_id);
        end if;
      end loop;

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

-- Dados para o robô de IA montar a resposta (só service_role)
create or replace function public.wa_robo_contexto(p_conversa uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'instrucoes', cfg.ia_instrucoes, 'empresa', (select e.nome from public.empresas e where e.id = c.empresa_id),
    'nome', c.nome_contato, 'ainda_sem_atendente', c.atendente is null,
    'mensagens', (select jsonb_agg(jsonb_build_object('d', x.direcao, 't', x.texto) order by x.criado_em)
                    from (select direcao, texto, criado_em from public.wa_mensagens where conversa_id = c.id and tipo <> 'reaction'
                           order by criado_em desc limit 20) x))
  from public.wa_conversas c join public.wa_config cfg on cfg.empresa_id = c.empresa_id where c.id = p_conversa
$$;
revoke all on function public.wa_robo_contexto(uuid) from public, anon, authenticated;
grant execute on function public.wa_robo_contexto(uuid) to service_role;

-- Envio de reação, contato e botões: tipos novos aceitos no preparo
create or replace function public.wa_preparar_especial(p_conversa uuid, p_tipo text, p_texto text, p_dados jsonb, p_responde_a text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); c public.wa_conversas%rowtype; ct public.wa_contas%rowtype; msg uuid;
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not public.pode('atendimento','criar') then raise exception 'Seu grupo de acesso não permite enviar mensagens.'; end if;
  if p_tipo not in ('reaction','contacts','interactive') then raise exception 'Tipo de envio inválido.'; end if;
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  select * into ct from public.wa_contas where id = c.conta_id;
  if not ct.ativa then raise exception 'Este número de WhatsApp está desativado.'; end if;
  if c.optout_em is not null then raise exception 'O cliente pediu para não receber mensagens (opt-out). Envio bloqueado.'; end if;
  if c.bloqueado_em is not null then raise exception 'Contato bloqueado. Desbloqueie para enviar.'; end if;
  if not public.wa_janela_aberta(c) then raise exception 'Passaram 24h desde a última mensagem do cliente. Use um modelo aprovado.'; end if;
  if p_tipo = 'reaction' then
    delete from public.wa_mensagens where conversa_id = c.id and tipo = 'reaction' and direcao = 'saida' and responde_a = p_responde_a;
  end if;
  insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, midia, responde_a, status, enviado_por)
  values (c.empresa_id, c.id, 'saida', p_tipo, p_texto, p_dados, p_responde_a, 'enviando', u->>'login')
  returning id into msg;
  if p_tipo <> 'reaction' then
    update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(p_texto, 200), atendente = coalesce(atendente, u->>'login') where id = c.id;
  end if;
  return jsonb_build_object('mensagem_id', msg, 'conversa_id', c.id, 'phone_number_id', ct.phone_number_id, 'para', c.wa_id);
end $$;

-- ---------- tarefas ----------
create table if not exists public.wa_tarefas (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  conversa_id  uuid references public.wa_conversas(id) on delete cascade,
  titulo       text not null,
  descricao    text,
  prazo        timestamptz,
  responsavel  text not null default (public.meu_usuario()->>'login'),
  criado_por   text default (public.meu_usuario()->>'login'),
  criado_em    timestamptz not null default now(),
  feita_em     timestamptz
);
create index if not exists wa_tarefas_pend_idx on public.wa_tarefas (empresa_id, prazo) where feita_em is null;
alter table public.wa_tarefas enable row level security;
drop policy if exists ver on public.wa_tarefas;
create policy ver on public.wa_tarefas for select to authenticated using (
  empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
  and (responsavel = public.meu_usuario()->>'login' or criado_por = public.meu_usuario()->>'login' or public.pode('atendimento','editar')
       or (conversa_id is not null and exists (select 1 from public.wa_conversas c where c.id = conversa_id and public.wa_ve_conversa(c)))));
drop policy if exists criar on public.wa_tarefas;
create policy criar on public.wa_tarefas for insert to authenticated with check (
  empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists mudar on public.wa_tarefas;
create policy mudar on public.wa_tarefas for update to authenticated
  using (empresa_id = public.minha_empresa() and (responsavel = public.meu_usuario()->>'login' or criado_por = public.meu_usuario()->>'login' or public.pode('atendimento','editar')))
  with check (empresa_id = public.minha_empresa());
drop policy if exists apagar on public.wa_tarefas;
create policy apagar on public.wa_tarefas for delete to authenticated
  using (empresa_id = public.minha_empresa() and (criado_por = public.meu_usuario()->>'login' or public.pode('atendimento','editar')));
grant select, insert, update, delete on public.wa_tarefas to authenticated;

-- ---------- recados (chat interno) ----------
create table if not exists public.wa_recados (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  de          text not null default (public.meu_usuario()->>'login'),
  para        text,            -- vazio = para todos
  texto       text not null,
  criado_em   timestamptz not null default now(),
  lido_por    text[] not null default '{}'
);
create index if not exists wa_recados_idx on public.wa_recados (empresa_id, criado_em desc);
alter table public.wa_recados enable row level security;
drop policy if exists ver on public.wa_recados;
create policy ver on public.wa_recados for select to authenticated using (
  empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
  and (para is null or para = public.meu_usuario()->>'login' or de = public.meu_usuario()->>'login'));
drop policy if exists criar on public.wa_recados;
create policy criar on public.wa_recados for insert to authenticated with check (
  empresa_id = public.minha_empresa() and public.pode('atendimento','ver') and de = public.meu_usuario()->>'login');
grant select, insert on public.wa_recados to authenticated;

create or replace function public.wa_recados_lidos() returns void
language sql security definer set search_path = public as $$
  update public.wa_recados set lido_por = array_append(lido_por, public.meu_usuario()->>'login')
   where empresa_id = public.minha_empresa() and not (public.meu_usuario()->>'login' = any (lido_por))
     and (para is null or para = public.meu_usuario()->>'login') and de <> public.meu_usuario()->>'login'
$$;

-- ---------- pastas de arquivos e modelos ativos ----------
alter table public.wa_arquivos  add column if not exists pasta     text;
alter table public.wa_templates add column if not exists ativo     boolean not null default true;
alter table public.wa_templates add column if not exists descricao text;

create or replace function public.wa_modelo_ajustar(p_id uuid, p_ativo boolean, p_descricao text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.pode('atendimento','editar') then raise exception 'Sem permissão para ajustar modelos.'; end if;
  update public.wa_templates set ativo = coalesce(p_ativo, ativo), descricao = p_descricao
   where id = p_id and empresa_id = public.minha_empresa();
end $$;

-- ---------- relatório extra: picos, tempos, origem, departamentos, online ----------
create or replace function public.wa_relatorio_extra(p_de timestamptz, p_ate timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare emp uuid := public.minha_empresa(); r jsonb;
begin
  if not public.pode('atendimento','ver') then raise exception 'Seu grupo de acesso não permite ver o atendimento.'; end if;
  with
  ent as (select criado_em at time zone 'America/Sao_Paulo' t from public.wa_mensagens
           where empresa_id = emp and direcao = 'entrada' and tipo <> 'reaction' and criado_em >= p_de and criado_em < p_ate),
  conv as (select c.*,
             (select min(m.criado_em) from public.wa_mensagens m where m.conversa_id = c.id and m.direcao = 'saida'
                and m.enviado_por is not null and m.enviado_por not in ('sistema','robo') and m.criado_em >= c.aberta_em) as primeira_resp
             from public.wa_conversas c where c.empresa_id = emp and c.aberta_em >= p_de and c.aberta_em < p_ate)
  select jsonb_build_object(
    'horas', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'qtd', q) order by h) from (select extract(hour from t)::int h, count(*) q from ent group by 1) z), '[]'),
    'dias',  coalesce((select jsonb_agg(jsonb_build_object('d', d, 'qtd', q) order by d) from (select extract(dow from t)::int d, count(*) q from ent group by 1) z), '[]'),
    'espera_mediana_seg', (select round(percentile_cont(0.5) within group (order by extract(epoch from primeira_resp - aberta_em))) from conv where primeira_resp is not null),
    'duracao_mediana_seg', (select round(percentile_cont(0.5) within group (order by extract(epoch from encerrada_em - aberta_em))) from conv where encerrada_em > aberta_em),
    'origens', coalesce((select jsonb_agg(jsonb_build_object('origem', o, 'qtd', q) order by q desc) from (
        select case when origem is not null then 'Anúncio: ' || coalesce(origem->>'headline', origem->>'source_type', 'sem título')
                    else coalesce(optin_origem, 'não informada') end o, count(*) q
          from public.wa_conversas where empresa_id = emp and criado_em >= p_de and criado_em < p_ate group by 1) z), '[]'),
    'departamentos', coalesce((select jsonb_agg(jsonb_build_object('nome', coalesce(d.nome, 'Sem departamento'), 'abertas', q, 'encerradas', e) order by q desc) from (
        select departamento_id, count(*) q, count(*) filter (where encerrada_em is not null) e from conv group by 1) z
        left join public.wa_departamentos d on d.id = z.departamento_id), '[]'),
    'online', coalesce((select jsonb_agg(jsonb_build_object('login', p.login, 'status', case when p.visto_em > now() - interval '3 minutes' then p.status else 'offline' end) order by p.login)
        from public.wa_presenca p where p.empresa_id = emp), '[]')
  ) into r;
  return r;
end $$;

-- ---------- permissões e tempo real ----------
revoke all on function public.wa_bloquear(uuid,text,boolean), public.wa_cartao(uuid,text,jsonb,numeric), public.wa_mudar_departamento(uuid,uuid),
  public.wa_presenca_marcar(text), public.wa_preparar_especial(uuid,text,text,jsonb,text), public.wa_recados_lidos(),
  public.wa_modelo_ajustar(uuid,boolean,text), public.wa_relatorio_extra(timestamptz,timestamptz) from public, anon;
grant execute on function public.wa_bloquear(uuid,text,boolean), public.wa_cartao(uuid,text,jsonb,numeric), public.wa_mudar_departamento(uuid,uuid),
  public.wa_presenca_marcar(text), public.wa_preparar_especial(uuid,text,text,jsonb,text), public.wa_recados_lidos(),
  public.wa_modelo_ajustar(uuid,boolean,text), public.wa_relatorio_extra(timestamptz,timestamptz) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_presenca;      exception when others then null; end;
  begin alter publication supabase_realtime add table public.wa_tarefas;       exception when others then null; end;
  begin alter publication supabase_realtime add table public.wa_recados;       exception when others then null; end;
  begin alter publication supabase_realtime add table public.wa_departamentos; exception when others then null; end;
end $$;

-- ---------- encaminhar arquivo recebido; não enviar para contato bloqueado ----------
create or replace function public.wa_preparar_midia(p_conversa uuid, p_midia jsonb, p_legenda text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); c public.wa_conversas%rowtype; ct public.wa_contas%rowtype;
        msg uuid; cam text := coalesce(p_midia->>'caminho',''); tipo text; nome text; leg text := nullif(trim(coalesce(p_legenda,'')),'');
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not public.pode('atendimento','criar') then raise exception 'Seu grupo de acesso não permite enviar mensagens.'; end if;
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  select * into ct from public.wa_contas where id = c.conta_id;
  if not ct.ativa then raise exception 'Este número de WhatsApp está desativado.'; end if;
  if c.optout_em is not null then raise exception 'O cliente pediu para não receber mensagens (opt-out). Envio bloqueado.'; end if;
  if c.bloqueado_em is not null then raise exception 'Contato bloqueado. Desbloqueie para enviar.'; end if;
  if not public.wa_janela_aberta(c) then
    raise exception 'Passaram 24h desde a última mensagem do cliente. Para mandar arquivo, retome a conversa com um modelo aprovado.';
  end if;
  if cam not like c.empresa_id::text || '/saida/%' and cam not like c.empresa_id::text || '/biblioteca/%'
     -- encaminhar: arquivo de outra conversa que a pessoa também enxerga
     and not exists (select 1 from public.wa_mensagens m join public.wa_conversas c2 on c2.id = m.conversa_id
                      where m.empresa_id = c.empresa_id and m.midia->>'caminho' = cam and public.wa_ve_conversa(c2)) then
    raise exception 'Arquivo inválido.';
  end if;
  tipo := public.wa_tipo_midia(p_midia->>'mime');
  nome := left(coalesce(nullif(trim(p_midia->>'nome'),''), regexp_replace(cam, '^.*/', '')), 120);
  if tipo = 'audio' then leg := null; end if;

  insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, midia, status, enviado_por)
  values (c.empresa_id, c.id, 'saida', tipo, leg,
          jsonb_build_object('caminho', cam, 'mime', p_midia->>'mime', 'nome', nome), 'enviando', u->>'login')
  returning id into msg;
  update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(coalesce(leg, '📎 ' || nome), 200),
         atendente = coalesce(atendente, u->>'login'), status = case when status = 'encerrada' then 'aberta' else status end
   where id = c.id;

  return jsonb_build_object('mensagem_id', msg, 'conversa_id', c.id, 'phone_number_id', ct.phone_number_id, 'para', c.wa_id,
                            'tipo', tipo, 'caminho', cam, 'nome', nome, 'legenda', leg);
end $$;

create or replace function public.wa_preparar_envio(p_conversa uuid, p_tipo text, p_texto text default null, p_template jsonb default null,
  p_conta uuid default null, p_telefone text default null, p_cliente text default null, p_responde_a text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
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
