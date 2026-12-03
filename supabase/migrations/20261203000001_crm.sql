-- =====================================================================
-- Wisecred CRM — estrutura do banco de dados (PostgreSQL / Supabase)
-- Versão 2 (02/12/2026): várias empresas no mesmo banco (revenda white label
-- ou licença mensal por usuário). Rodar uma vez no SQL Editor do Supabase.
--
-- Ideia: cada lista do sistema atual vira uma tabela com o mesmo formato
-- (empresa + id + dados em JSON). Assim as telas já validadas mudam o mínimo.
-- Cada empresa cliente só enxerga os próprios dados (isolamento no banco).
-- Dentro da empresa valem os grupos de acesso (RLS): ninguém vê ou altera o
-- que o grupo dele não permite, nem mexendo no navegador.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 0. Empresas (clientes da licença) e administradores da plataforma
-- ---------------------------------------------------------------------
create table if not exists public.empresas (
  id              uuid primary key default gen_random_uuid(),
  nome            text not null,               -- nome fantasia mostrado no sistema
  razao_social    text,
  cnpj            text unique,
  slug            text unique,                 -- endereço: <slug>.seudominio.com.br
  marca           jsonb not null default '{}'::jsonb,  -- white label: logo, cores, nome do sistema
  plano           text not null default 'por_usuario', -- por_usuario | white_label | interno
  limite_usuarios int,                          -- licenças contratadas (null = sem limite)
  ativa           boolean not null default true,
  criado_em       timestamptz not null default now()
);
alter table public.empresas enable row level security;

-- Quem administra a plataforma (você): cria empresas, vê uso e licenças
create table if not exists public.plataforma_admins (
  email text primary key
);
alter table public.plataforma_admins enable row level security;

create or replace function public.sou_admin_plataforma() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.plataforma_admins a where a.email = lower(coalesce(auth.jwt()->>'email','')))
$$;

-- ---------------------------------------------------------------------
-- 1. Tabelas (uma por lista do sistema), sempre ligadas a uma empresa
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['clientes','propostas','tabelas','borderos','metas','materiais','documentos',
                           'campanhas','atendimentos','lancamentos','usuarios','comunicados','bonus','cadastros']
  loop
    execute format($f$
      create table if not exists public.%I (
        empresa_id     uuid not null references public.empresas(id) on delete cascade,
        id             text not null,
        data           jsonb not null default '{}'::jsonb,
        criado_em      timestamptz not null default now(),
        atualizado_em  timestamptz not null default now(),
        atualizado_por uuid,
        primary key (empresa_id, id)
      )$f$, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Colunas calculadas para filtros e relatórios rápidos
alter table public.propostas
  add column if not exists status      text generated always as (data->>'status') stored,
  add column if not exists vendedor    text generated always as (data->>'vendedor') stored,
  add column if not exists loja        text generated always as (data->>'loja') stored,
  add column if not exists cliente_id  text generated always as (data->>'clienteId') stored,
  add column if not exists data_prop   text generated always as (data->>'data') stored,
  add column if not exists banco       text generated always as (data->>'banco') stored;
create index if not exists propostas_status_idx   on public.propostas (empresa_id, status);
create index if not exists propostas_vendedor_idx on public.propostas (empresa_id, vendedor);
create index if not exists propostas_cliente_idx  on public.propostas (empresa_id, cliente_id);
create index if not exists propostas_data_idx     on public.propostas (empresa_id, data_prop);

alter table public.clientes
  add column if not exists cpf  text generated always as (regexp_replace(coalesce(data->>'cpf',''), '\D', '', 'g')) stored,
  add column if not exists nome text generated always as (lower(data->>'nome')) stored;
create index if not exists clientes_cpf_idx  on public.clientes (empresa_id, cpf);
create index if not exists clientes_nome_idx on public.clientes (empresa_id, nome);

-- O e-mail de login é único na plataforma toda: cada login pertence a uma empresa
alter table public.usuarios
  add column if not exists login text generated always as (lower(data->>'login')) stored;
create unique index if not exists usuarios_login_idx on public.usuarios (login) where login is not null and login <> '';

alter table public.atendimentos
  add column if not exists cliente_id text generated always as (data->>'clienteId') stored;
create index if not exists atendimentos_cliente_idx on public.atendimentos (empresa_id, cliente_id);

alter table public.documentos
  add column if not exists cliente_id text generated always as (data->>'clienteId') stored;
create index if not exists documentos_cliente_idx on public.documentos (empresa_id, cliente_id);

-- ---------------------------------------------------------------------
-- 2. Quem está usando, de qual empresa, e o que o grupo dele pode fazer
-- ---------------------------------------------------------------------
create or replace function public.meu_usuario() returns jsonb
language sql stable security definer set search_path = public as $$
  select u.data || jsonb_build_object('_empresa', u.empresa_id) from public.usuarios u
  join public.empresas e on e.id = u.empresa_id and e.ativa
  where u.login = lower(coalesce(auth.jwt()->>'email',''))
    and coalesce((u.data->>'bloqueado')::boolean, false) = false
  limit 1
$$;

create or replace function public.minha_empresa() returns uuid
language sql stable security definer set search_path = public as $$
  select (public.meu_usuario()->>'_empresa')::uuid
$$;

create or replace function public.sou_master() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((public.meu_usuario()->>'master')::boolean, false)
$$;

-- Dia da semana e horário permitidos pelo grupo (dias: seg..dom + feriado)
create or replace function public.dentro_do_horario(g jsonb) returns boolean
language plpgsql stable as $$
declare agora timestamp := now() at time zone 'America/Sao_Paulo';
        dow int := extract(isodow from agora)::int;  -- 1 = segunda ... 7 = domingo
        h text := to_char(agora, 'HH24:MI'); faixa jsonb;
begin
  if g is null then return false; end if;
  if g->'dias' is not null and coalesce((g->'dias'->>(dow-1))::int, 1) = 0 then return false; end if;
  faixa := case when dow >= 6 then g->'hFds' else g->'hSem' end;
  if faixa is null or jsonb_array_length(faixa) < 2 then return true; end if;
  return h >= (faixa->>0) and h <= (faixa->>1);
end $$;

-- pode('propostas','editar') -> o grupo do usuário permite? (sempre dentro da empresa dele)
create or replace function public.pode(modulo text, acao text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); g jsonb;
begin
  if u is null then return false; end if;
  if coalesce((u->>'master')::boolean, false) then return true; end if;
  select x into g from public.cadastros c, jsonb_array_elements(c.data->'gruposAcesso') x
   where c.empresa_id = (u->>'_empresa')::uuid and c.id = 'base' and x->>'nome' = u->>'grupo' limit 1;
  if g is null or not public.dentro_do_horario(g) then return false; end if;
  return coalesce((g->'perms'->modulo->>acao)::boolean, false);
end $$;

-- Vendedor sem "todas as lojas" só enxerga a própria produção
create or replace function public.ve_proposta(p jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.meu_usuario();
begin
  if u is null then return false; end if;
  if coalesce((u->>'master')::boolean,false) or coalesce((u->>'todasLojas')::boolean,false) then return true; end if;
  if coalesce(u->>'vendedor','') <> '' and (p->>'vendedor' = u->>'vendedor' or p->>'participante' = u->>'vendedor') then return true; end if;
  if coalesce(u->>'vendedor','') = '' and coalesce(u->>'loja','') <> '' and p->>'loja' = u->>'loja' then return true; end if;
  return false;
end $$;

create or replace function public.ve_cliente(cid text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); emp uuid := (u->>'_empresa')::uuid;
begin
  if u is null then return false; end if;
  if coalesce((u->>'master')::boolean,false) or coalesce((u->>'todosClientes')::boolean,false)
     or coalesce((u->>'todasLojas')::boolean,false) then return true; end if;
  -- cliente cadastrado por ele ou com proposta dele
  return exists (select 1 from public.clientes c where c.empresa_id = emp and c.id = cid and c.data->>'criadoPorLogin' = u->>'login')
      or exists (select 1 from public.propostas p where p.empresa_id = emp and p.cliente_id = cid and public.ve_proposta(p.data));
end $$;

-- ---------------------------------------------------------------------
-- 3. Regras de acesso (RLS) por tabela: sempre "da minha empresa" + grupo
-- ---------------------------------------------------------------------
create or replace function public.modulo_de(tabela text) returns text language sql immutable as $$
  select case tabela
    when 'clientes' then 'clientes'   when 'documentos' then 'clientes'
    when 'propostas' then 'propostas' when 'borderos' then 'comissao'
    when 'tabelas' then 'comissao'    when 'bonus' then 'comissao'
    when 'metas' then 'relatorios'    when 'materiais' then 'admin'
    when 'campanhas' then 'atendimento' when 'atendimentos' then 'atendimento'
    when 'lancamentos' then 'financeiro'
    when 'usuarios' then 'empresa'    when 'comunicados' then 'empresa'
    else 'admin' end
$$;

do $$
declare t text; m text; e text := 'empresa_id = public.minha_empresa()';
begin
  foreach t in array array['tabelas','borderos','metas','materiais','campanhas','atendimentos',
                           'lancamentos','usuarios','comunicados','bonus']
  loop
    m := public.modulo_de(t);
    execute format('drop policy if exists ver on public.%I', t);
    execute format('drop policy if exists criar on public.%I', t);
    execute format('drop policy if exists editar on public.%I', t);
    execute format('drop policy if exists excluir on public.%I', t);
    execute format('create policy ver on public.%I for select to authenticated using (%s and (public.pode(%L,''ver'') or %L in (''tabelas'',''comunicados'',''materiais'')))', t, e, m, t);
    execute format('create policy criar on public.%I for insert to authenticated with check (%s and public.pode(%L,''criar''))', t, e, m);
    execute format('create policy editar on public.%I for update to authenticated using (%s and public.pode(%L,''editar'')) with check (%s)', t, e, m, e);
    execute format('create policy excluir on public.%I for delete to authenticated using (%s and public.pode(%L,''excluir''))', t, e, m);
  end loop;
end $$;

-- Cada um pode ler o próprio cadastro de usuário (para o sistema saber o grupo)
drop policy if exists ver_proprio on public.usuarios;
create policy ver_proprio on public.usuarios for select to authenticated using (login = lower(coalesce(auth.jwt()->>'email','')));

-- Limite de licenças: não deixa cadastrar mais usuários ativos que o contratado
create or replace function public.checar_licencas() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; usados int;
begin
  select limite_usuarios into lim from public.empresas where id = new.empresa_id;
  if lim is null or coalesce((new.data->>'bloqueado')::boolean,false) then return new; end if;
  select count(*) into usados from public.usuarios u
   where u.empresa_id = new.empresa_id and u.id <> new.id and coalesce((u.data->>'bloqueado')::boolean,false) = false;
  if usados >= lim then
    raise exception 'Limite de % usuários ativos do plano atingido. Bloqueie um usuário ou contrate mais licenças.', lim;
  end if;
  return new;
end $$;
drop trigger if exists checar_licencas on public.usuarios;
create trigger checar_licencas before insert or update on public.usuarios for each row execute function public.checar_licencas();

-- Cadastros (bancos, status, grupos...): todos os usuários ativos da empresa leem
drop policy if exists ver on public.cadastros;      create policy ver on public.cadastros for select to authenticated using (empresa_id = public.minha_empresa());
drop policy if exists criar on public.cadastros;    create policy criar on public.cadastros for insert to authenticated with check (empresa_id = public.minha_empresa() and public.pode('admin','editar'));
drop policy if exists editar on public.cadastros;   create policy editar on public.cadastros for update to authenticated using (empresa_id = public.minha_empresa() and public.pode('admin','editar')) with check (empresa_id = public.minha_empresa());
drop policy if exists excluir on public.cadastros;  create policy excluir on public.cadastros for delete to authenticated using (empresa_id = public.minha_empresa() and public.sou_master());

-- Propostas: empresa + permissão da tela + só a própria produção para quem não tem "todas as lojas"
drop policy if exists ver on public.propostas;      create policy ver on public.propostas for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('propostas','ver') and public.ve_proposta(data));
drop policy if exists criar on public.propostas;    create policy criar on public.propostas for insert to authenticated with check (empresa_id = public.minha_empresa() and public.pode('propostas','criar') and public.ve_proposta(data));
drop policy if exists editar on public.propostas;   create policy editar on public.propostas for update to authenticated using (empresa_id = public.minha_empresa() and public.pode('propostas','editar') and public.ve_proposta(data)) with check (empresa_id = public.minha_empresa() and public.ve_proposta(data));
drop policy if exists excluir on public.propostas;  create policy excluir on public.propostas for delete to authenticated using (empresa_id = public.minha_empresa() and public.pode('propostas','excluir') and public.ve_proposta(data));

-- Clientes e documentos
drop policy if exists ver on public.clientes;       create policy ver on public.clientes for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('clientes','ver') and public.ve_cliente(id));
drop policy if exists criar on public.clientes;     create policy criar on public.clientes for insert to authenticated with check (empresa_id = public.minha_empresa() and public.pode('clientes','criar'));
drop policy if exists editar on public.clientes;    create policy editar on public.clientes for update to authenticated using (empresa_id = public.minha_empresa() and public.pode('clientes','editar') and public.ve_cliente(id)) with check (empresa_id = public.minha_empresa());
drop policy if exists excluir on public.clientes;   create policy excluir on public.clientes for delete to authenticated using (empresa_id = public.minha_empresa() and public.pode('clientes','excluir') and public.ve_cliente(id));
drop policy if exists ver on public.documentos;     create policy ver on public.documentos for select to authenticated using (empresa_id = public.minha_empresa() and public.pode('clientes','ver') and public.ve_cliente(cliente_id));
drop policy if exists criar on public.documentos;   create policy criar on public.documentos for insert to authenticated with check (empresa_id = public.minha_empresa() and (public.pode('clientes','editar') or public.pode('clientes','criar')));
drop policy if exists editar on public.documentos;  create policy editar on public.documentos for update to authenticated using (empresa_id = public.minha_empresa() and public.pode('clientes','editar') and public.ve_cliente(cliente_id)) with check (empresa_id = public.minha_empresa());
drop policy if exists excluir on public.documentos; create policy excluir on public.documentos for delete to authenticated using (empresa_id = public.minha_empresa() and public.pode('clientes','excluir') and public.ve_cliente(cliente_id));

-- Empresas: cada usuário lê a própria (nome, marca); o admin da plataforma vê e cadastra todas
drop policy if exists ver on public.empresas;   create policy ver on public.empresas for select to authenticated using (id = public.minha_empresa() or public.sou_admin_plataforma());
drop policy if exists gerir on public.empresas; create policy gerir on public.empresas for all to authenticated using (public.sou_admin_plataforma()) with check (public.sou_admin_plataforma());
drop policy if exists ver on public.plataforma_admins; create policy ver on public.plataforma_admins for select to authenticated using (public.sou_admin_plataforma());

-- ---------------------------------------------------------------------
-- 4. Carimbo de empresa/autor + log de auditoria (LGPD)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria (
  id         bigserial primary key,
  empresa_id uuid,
  em         timestamptz not null default now(),
  usuario    uuid,
  email      text,
  tabela     text not null,
  registro   text,
  acao       text not null,          -- INSERT, UPDATE, DELETE, EXPORT
  antes      jsonb,
  depois     jsonb
);
alter table public.auditoria enable row level security;
drop policy if exists ver on public.auditoria;
create policy ver on public.auditoria for select to authenticated using (empresa_id = public.minha_empresa() and public.sou_master());
create index if not exists auditoria_em_idx on public.auditoria (empresa_id, em desc);
create index if not exists auditoria_reg_idx on public.auditoria (empresa_id, tabela, registro);

-- Preenche a empresa sozinho (a tela não precisa mandar) e carimba quem alterou
create or replace function public.carimbar() returns trigger language plpgsql as $$
begin
  if new.empresa_id is null then new.empresa_id := public.minha_empresa(); end if;
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  if tg_op = 'UPDATE' then new.criado_em := old.criado_em; new.empresa_id := old.empresa_id; end if;
  return new;
end $$;

create or replace function public.auditar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.auditoria (empresa_id, usuario, email, tabela, registro, acao, antes, depois)
  values (coalesce(new.empresa_id, old.empresa_id), auth.uid(), auth.jwt()->>'email', tg_table_name,
          coalesce(new.id, old.id), tg_op,
          case when tg_op <> 'INSERT' then old.data end,
          case when tg_op <> 'DELETE' then new.data end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['clientes','propostas','tabelas','borderos','metas','materiais','documentos',
                           'campanhas','atendimentos','lancamentos','usuarios','comunicados','bonus','cadastros']
  loop
    execute format('alter table public.%I alter column empresa_id set default public.minha_empresa()', t);
    execute format('drop trigger if exists carimbar on public.%I', t);
    execute format('create trigger carimbar before insert or update on public.%I for each row execute function public.carimbar()', t);
    execute format('drop trigger if exists auditar on public.%I', t);
    execute format('create trigger auditar after insert or update or delete on public.%I for each row execute function public.auditar()', t);
  end loop;
end $$;

-- Registrar exportação de dados de clientes (chamado pelo botão "Baixar Excel")
create or replace function public.registrar_exportacao(tela text, linhas int) returns void
language sql security definer set search_path = public as $$
  insert into public.auditoria (empresa_id, usuario, email, tabela, registro, acao, depois)
  values (public.minha_empresa(), auth.uid(), auth.jwt()->>'email', tela, null, 'EXPORT', jsonb_build_object('linhas', linhas));
$$;

-- Uso por empresa (para cobrar licença mensal por usuário)
drop view if exists public.uso_licencas;
create view public.uso_licencas as  -- roda como dono: conta tudo, mas filtra abaixo
  select e.id, e.nome, e.plano, e.limite_usuarios, e.ativa,
         (select count(*) from public.usuarios u where u.empresa_id = e.id and coalesce((u.data->>'bloqueado')::boolean,false) = false) as usuarios_ativos,
         (select count(*) from public.propostas p where p.empresa_id = e.id) as propostas
  from public.empresas e
  where public.sou_admin_plataforma() or e.id = public.minha_empresa();

-- Criar uma empresa nova já com o usuário master dela (só o admin da plataforma)
create or replace function public.criar_empresa(p_nome text, p_cnpj text, p_email_master text, p_nome_master text, p_limite int default null, p_plano text default 'por_usuario')
returns uuid language plpgsql security definer set search_path = public as $$
declare nova uuid;
begin
  if not public.sou_admin_plataforma() then raise exception 'Somente o administrador da plataforma pode criar empresas.'; end if;
  insert into public.empresas (nome, cnpj, plano, limite_usuarios) values (p_nome, p_cnpj, p_plano, p_limite) returning id into nova;
  insert into public.usuarios (empresa_id, id, data) values (nova, 'master', jsonb_build_object('login', lower(p_email_master), 'nome', p_nome_master, 'master', true));
  return nova;
end $$;

-- ---------------------------------------------------------------------
-- 5. Acesso da API e atualização em tempo real
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.auditoria from authenticated;
grant select on public.auditoria to authenticated;
revoke all on public.plataforma_admins from authenticated;
grant select on public.plataforma_admins to authenticated;
grant select on public.uso_licencas to authenticated;
grant execute on function public.registrar_exportacao(text,int) to authenticated;
grant execute on function public.criar_empresa(text,text,text,text,int,text) to authenticated;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['clientes','propostas','tabelas','borderos','metas','materiais','documentos',
                             'campanhas','atendimentos','lancamentos','usuarios','comunicados','bonus','cadastros']
    loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;
      end;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Arquivos dos clientes (Supabase Storage, bucket privado "documentos")
--    Caminho de cada arquivo: <empresa_id>/<cliente_id>/<arquivo>
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('documentos', 'documentos', false) on conflict (id) do nothing;
    execute 'drop policy if exists crm_docs_ver on storage.objects';
    execute 'drop policy if exists crm_docs_enviar on storage.objects';
    execute 'drop policy if exists crm_docs_excluir on storage.objects';
    execute $p$create policy crm_docs_ver on storage.objects for select to authenticated
      using (bucket_id = 'documentos' and split_part(name, '/', 1) = public.minha_empresa()::text and public.pode('clientes','ver'))$p$;
    execute $p$create policy crm_docs_enviar on storage.objects for insert to authenticated
      with check (bucket_id = 'documentos' and split_part(name, '/', 1) = public.minha_empresa()::text and (public.pode('clientes','criar') or public.pode('clientes','editar')))$p$;
    execute $p$create policy crm_docs_excluir on storage.objects for delete to authenticated
      using (bucket_id = 'documentos' and split_part(name, '/', 1) = public.minha_empresa()::text and public.pode('clientes','excluir'))$p$;
  end if;
end $$;
