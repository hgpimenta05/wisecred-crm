-- =====================================================================
-- Wisecred CRM — Conversas: transferir, nota interna e motivo ao encerrar
-- (04/12/2026). Rodar DEPOIS de 20261204000004. Pode rodar mais de uma vez.
--  * wa_notas: notas internas e eventos da conversa (o cliente não vê).
--  * wa_motivos: motivos de encerramento da empresa.
--  * wa_equipe(): lista de colegas para transferir.
--  * wa_transferir / wa_nota / wa_encerrar: fazem a ação e registram o evento.
-- =====================================================================

create table if not exists public.wa_notas (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references public.empresas(id) on delete cascade,
  conversa_id  uuid not null references public.wa_conversas(id) on delete cascade,
  tipo         text not null default 'nota' check (tipo in ('nota','evento')),
  texto        text not null,
  autor        text,
  criado_em    timestamptz not null default now()
);
create index if not exists wa_notas_conversa_idx on public.wa_notas (conversa_id, criado_em);
alter table public.wa_notas enable row level security;

create table if not exists public.wa_motivos (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  nome        text not null check (length(trim(nome)) between 1 and 60),
  ordem       int not null default 0,
  criado_em   timestamptz not null default now()
);
create unique index if not exists wa_motivos_nome_uk on public.wa_motivos (empresa_id, lower(nome));
alter table public.wa_motivos enable row level security;

alter table public.wa_conversas add column if not exists motivo_encerramento text;
alter table public.wa_conversas add column if not exists encerrada_em timestamptz;
alter table public.wa_conversas add column if not exists encerrada_por text;

-- Políticas
drop policy if exists ver on public.wa_notas;
create policy ver on public.wa_notas for select to authenticated using (
  empresa_id = public.minha_empresa()
  and exists (select 1 from public.wa_conversas c where c.id = conversa_id and public.wa_ve_conversa(c)));
drop policy if exists ver on public.wa_motivos;
create policy ver on public.wa_motivos for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_motivos;
create policy gerir on public.wa_motivos for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'));
revoke all on public.wa_notas from authenticated;
grant select on public.wa_notas to authenticated;
grant select, insert, update, delete on public.wa_motivos to authenticated;

-- Colegas da empresa (para transferir). Só login e nome.
create or replace function public.wa_equipe() returns table (login text, nome text)
language sql stable security definer set search_path = public as $$
  select u.login, coalesce(nullif(u.data->>'nome',''), nullif(u.data->>'vendedor',''), split_part(u.login,'@',1))
  from public.usuarios u
  where u.empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
    and u.login is not null and u.login <> ''
    and coalesce((u.data->>'bloqueado')::boolean, false) = false
  order by 2
$$;

-- Confere se o usuário pode mexer na conversa e devolve a linha
create or replace function public.wa_conversa_editavel(p_conversa uuid) returns public.wa_conversas
language plpgsql stable security definer set search_path = public as $$
declare c public.wa_conversas%rowtype;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if not public.pode('atendimento','editar') then raise exception 'Seu grupo de acesso não permite alterar conversas.'; end if;
  return c;
end $$;

create or replace function public.wa_nota(p_conversa uuid, p_texto text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; u jsonb := public.meu_usuario(); nid uuid;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if length(trim(coalesce(p_texto,''))) = 0 then raise exception 'Escreva a nota.'; end if;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'nota', trim(p_texto), u->>'login') returning id into nid;
  return nid;
end $$;

create or replace function public.wa_transferir(p_conversa uuid, p_para text, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; u jsonb := public.meu_usuario(); para text := lower(trim(coalesce(p_para,''))); nome_para text;
begin
  c := public.wa_conversa_editavel(p_conversa);
  if para = '' then
    nome_para := 'a fila (sem atendente)';
  else
    select coalesce(nullif(x.data->>'nome',''), split_part(x.login,'@',1)) into nome_para from public.usuarios x
     where x.empresa_id = c.empresa_id and x.login = para and coalesce((x.data->>'bloqueado')::boolean,false) = false;
    if nome_para is null then raise exception 'Colega não encontrado nesta empresa.'; end if;
  end if;
  update public.wa_conversas set atendente = nullif(para,''), status = case when status = 'encerrada' then 'aberta' else status end where id = c.id;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'evento', 'Transferida para ' || nome_para || coalesce(': ' || nullif(trim(p_nota),''), ''), u->>'login');
end $$;

create or replace function public.wa_encerrar(p_conversa uuid, p_motivo text, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; u jsonb := public.meu_usuario();
begin
  c := public.wa_conversa_editavel(p_conversa);
  if length(trim(coalesce(p_motivo,''))) = 0 then raise exception 'Escolha o motivo do encerramento.'; end if;
  update public.wa_conversas set status = 'encerrada', motivo_encerramento = trim(p_motivo), encerrada_em = now(), encerrada_por = u->>'login' where id = c.id;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'evento', 'Encerrada. Motivo: ' || trim(p_motivo) || coalesce(' — ' || nullif(trim(p_obs),''), ''), u->>'login');
end $$;

revoke all on function public.wa_equipe(), public.wa_conversa_editavel(uuid), public.wa_nota(uuid,text),
  public.wa_transferir(uuid,text,text), public.wa_encerrar(uuid,text,text) from public, anon;
grant execute on function public.wa_equipe(), public.wa_nota(uuid,text),
  public.wa_transferir(uuid,text,text), public.wa_encerrar(uuid,text,text) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_notas; exception when others then null; end;
  begin alter publication supabase_realtime add table public.wa_motivos; exception when others then null; end;
end $$;

-- Motivos iniciais para empresas que ainda não têm
insert into public.wa_motivos (empresa_id, nome, ordem)
select e.id, v.nome, v.ordem from public.empresas e
cross join (values ('Contrato fechado',0),('Sem margem',1),('Sem interesse',2),('Não respondeu',3),
                   ('Já contratou com outro',4),('Contato errado',5),('Só tirou dúvida',6),('Outro',7)) v(nome, ordem)
where not exists (select 1 from public.wa_motivos m where m.empresa_id = e.id);
