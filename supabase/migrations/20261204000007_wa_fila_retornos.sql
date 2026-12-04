-- =====================================================================
-- Wisecred CRM — Conversas: fixar, marcar como não lida e retornos
-- (04/12/2026). Rodar DEPOIS de 20261204000006. Pode rodar mais de uma vez.
--  * fixada_por: logins que fixaram a conversa no topo (cada um fixa as suas).
--  * wa_retornos: lembrete para retomar o cliente numa data e hora.
-- =====================================================================

alter table public.wa_conversas add column if not exists fixada_por text[] not null default '{}';

create or replace function public.wa_fixar(p_conversa uuid, p_fixar boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; eu text := public.meu_usuario()->>'login';
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  update public.wa_conversas set fixada_por = case when p_fixar then array_append(array_remove(fixada_por, eu), eu) else array_remove(fixada_por, eu) end
   where id = p_conversa;
end $$;

create or replace function public.wa_marcar_nao_lida(p_conversa uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  update public.wa_conversas set nao_lidas = greatest(nao_lidas, 1) where id = p_conversa;
end $$;

create table if not exists public.wa_retornos (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  conversa_id  uuid not null references public.wa_conversas(id) on delete cascade,
  quando       timestamptz not null,
  texto        text,
  dono         text not null default (public.meu_usuario()->>'login'),   -- quem deve retomar
  criado_por   text default (public.meu_usuario()->>'login'),
  criado_em    timestamptz not null default now(),
  feito_em     timestamptz
);
create index if not exists wa_retornos_pend_idx on public.wa_retornos (empresa_id, quando) where feito_em is null;
create index if not exists wa_retornos_conv_idx on public.wa_retornos (conversa_id);
alter table public.wa_retornos enable row level security;

drop policy if exists ver on public.wa_retornos;
create policy ver on public.wa_retornos for select to authenticated using (
  empresa_id = public.minha_empresa()
  and exists (select 1 from public.wa_conversas c where c.id = conversa_id and public.wa_ve_conversa(c)));
drop policy if exists criar on public.wa_retornos;
create policy criar on public.wa_retornos for insert to authenticated with check (
  empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
  and exists (select 1 from public.wa_conversas c where c.id = conversa_id and c.empresa_id = wa_retornos.empresa_id and public.wa_ve_conversa(c)));
drop policy if exists mudar on public.wa_retornos;
create policy mudar on public.wa_retornos for update to authenticated
  using (empresa_id = public.minha_empresa() and (dono = public.meu_usuario()->>'login' or criado_por = public.meu_usuario()->>'login' or public.sou_master()))
  with check (empresa_id = public.minha_empresa());
drop policy if exists apagar on public.wa_retornos;
create policy apagar on public.wa_retornos for delete to authenticated
  using (empresa_id = public.minha_empresa() and (dono = public.meu_usuario()->>'login' or criado_por = public.meu_usuario()->>'login' or public.sou_master()));

grant select, insert, update, delete on public.wa_retornos to authenticated;
revoke all on function public.wa_fixar(uuid,boolean), public.wa_marcar_nao_lida(uuid) from public, anon;
grant execute on function public.wa_fixar(uuid,boolean), public.wa_marcar_nao_lida(uuid) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_retornos; exception when others then null; end;
end $$;
