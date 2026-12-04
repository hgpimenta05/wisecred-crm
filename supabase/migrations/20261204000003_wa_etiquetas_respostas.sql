-- =====================================================================
-- Wisecred CRM — Conversas: etiquetas e mensagens rápidas (04/12/2026)
-- Rodar DEPOIS de 20261203000002_whatsapp.sql. Pode rodar mais de uma vez.
--  * wa_etiquetas: catálogo de etiquetas da empresa (nome + cor).
--    A conversa guarda os nomes em wa_conversas.etiquetas (já existia).
--    Renomear ou apagar uma etiqueta atualiza as conversas sozinho.
--  * wa_respostas: mensagens rápidas com atalho "/". dono = null é da
--    equipe toda; dono = login é só daquela pessoa.
-- =====================================================================

create table if not exists public.wa_etiquetas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  nome        text not null check (length(trim(nome)) between 1 and 40),
  cor         text not null default '#64748b' check (cor ~ '^#[0-9a-fA-F]{6}$'),
  ordem       int not null default 0,
  criado_por  text default (public.meu_usuario()->>'login'),
  criado_em   timestamptz not null default now()
);
create unique index if not exists wa_etiquetas_nome_uk on public.wa_etiquetas (empresa_id, lower(nome));
alter table public.wa_etiquetas enable row level security;

create table if not exists public.wa_respostas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  atalho      text not null check (atalho ~ '^/\S'),
  texto       text not null check (length(trim(texto)) > 0),
  dono        text,                                    -- null = equipe; login = só da pessoa
  criado_por  text default (public.meu_usuario()->>'login'),
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists wa_respostas_emp_idx on public.wa_respostas (empresa_id, lower(atalho));
alter table public.wa_respostas enable row level security;

-- Renomear/apagar etiqueta reflete nas conversas da empresa
create or replace function public.wa_etiqueta_propaga() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.nome is distinct from old.nome then
    update public.wa_conversas set etiquetas = array_replace(etiquetas, old.nome, new.nome)
     where empresa_id = old.empresa_id and old.nome = any(etiquetas);
  elsif tg_op = 'DELETE' then
    update public.wa_conversas set etiquetas = array_remove(etiquetas, old.nome)
     where empresa_id = old.empresa_id and old.nome = any(etiquetas);
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists wa_etiqueta_propaga on public.wa_etiquetas;
create trigger wa_etiqueta_propaga after update or delete on public.wa_etiquetas
  for each row execute function public.wa_etiqueta_propaga();

-- Políticas: ver = quem usa o atendimento; gerir etiquetas e respostas da equipe = quem edita o atendimento
drop policy if exists ver on public.wa_etiquetas;
create policy ver on public.wa_etiquetas for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_etiquetas;
create policy gerir on public.wa_etiquetas for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'));

drop policy if exists ver on public.wa_respostas;
create policy ver on public.wa_respostas for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
         and (dono is null or dono = public.meu_usuario()->>'login' or public.sou_master()));
drop policy if exists gerir on public.wa_respostas;
create policy gerir on public.wa_respostas for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
         and (dono = public.meu_usuario()->>'login' or public.sou_master()
              or (dono is null and public.pode('atendimento','editar'))))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','ver')
         and (dono = public.meu_usuario()->>'login' or public.sou_master()
              or (dono is null and public.pode('atendimento','editar'))));

grant select, insert, update, delete on public.wa_etiquetas, public.wa_respostas to authenticated;

-- Tempo real (a lista de etiquetas e respostas atualiza nas telas abertas)
do $$ begin
  begin alter publication supabase_realtime add table public.wa_etiquetas; exception when others then null; end;
  begin alter publication supabase_realtime add table public.wa_respostas; exception when others then null; end;
end $$;
