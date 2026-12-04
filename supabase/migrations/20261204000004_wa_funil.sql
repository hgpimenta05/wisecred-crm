-- =====================================================================
-- Wisecred CRM — Conversas: funil de atendimento (Kanban) (04/12/2026)
-- Rodar DEPOIS de 20261204000003. Pode rodar mais de uma vez.
--  * wa_funil_etapas: colunas do funil de cada empresa (nome, cor, ordem,
--    tipo aberto | ganho | perdido).
--  * Cada conversa ganha etapa, desde quando está nela, valor estimado e
--    qualificação. Conversa sem etapa aparece na primeira coluna.
-- =====================================================================

create table if not exists public.wa_funil_etapas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  nome        text not null check (length(trim(nome)) between 1 and 40),
  cor         text not null default '#64748b' check (cor ~ '^#[0-9a-fA-F]{6}$'),
  ordem       int not null default 0,
  tipo        text not null default 'aberto' check (tipo in ('aberto','ganho','perdido')),
  criado_em   timestamptz not null default now()
);
create unique index if not exists wa_funil_etapas_nome_uk on public.wa_funil_etapas (empresa_id, lower(nome));
alter table public.wa_funil_etapas enable row level security;

alter table public.wa_conversas add column if not exists etapa_id uuid references public.wa_funil_etapas(id) on delete set null;
alter table public.wa_conversas add column if not exists etapa_desde timestamptz;
alter table public.wa_conversas add column if not exists valor_estimado numeric(12,2);
alter table public.wa_conversas add column if not exists qualificacao text check (qualificacao in ('qualificado','desqualificado'));
create index if not exists wa_conversas_etapa_idx on public.wa_conversas (empresa_id, etapa_id);

-- Etapa de outra empresa não entra; ao mudar de etapa, marca desde quando
create or replace function public.wa_conversa_etapa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.etapa_id is distinct from old.etapa_id then
    if new.etapa_id is not null and not exists (select 1 from public.wa_funil_etapas e where e.id = new.etapa_id and e.empresa_id = new.empresa_id) then
      raise exception 'Etapa inválida.';
    end if;
    new.etapa_desde := now();
  end if;
  return new;
end $$;
drop trigger if exists wa_conversa_etapa on public.wa_conversas;
create trigger wa_conversa_etapa before update on public.wa_conversas
  for each row execute function public.wa_conversa_etapa();

drop policy if exists ver on public.wa_funil_etapas;
create policy ver on public.wa_funil_etapas for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_funil_etapas;
create policy gerir on public.wa_funil_etapas for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'));

grant select, insert, update, delete on public.wa_funil_etapas to authenticated;
grant update (etapa_id, valor_estimado, qualificacao) on public.wa_conversas to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_funil_etapas; exception when others then null; end;
end $$;

-- Colunas iniciais (as mesmas do Megazap) para empresas que ainda não têm funil
insert into public.wa_funil_etapas (empresa_id, nome, cor, ordem, tipo)
select e.id, v.nome, v.cor, v.ordem, v.tipo
from public.empresas e
cross join (values
  ('Recepção/1º Contato',      '#a3a10e', 0,  'aberto'),
  ('Aguardando Resposta',      '#eab308', 1,  'aberto'),
  ('Qualificação',             '#f97316', 2,  'aberto'),
  ('Follow-up - FRIOS',        '#06b6d4', 3,  'aberto'),
  ('Follow-up - QUENTES',      '#a855f7', 4,  'aberto'),
  ('Em Negociação',            '#22c55e', 5,  'aberto'),
  ('Em Fechamento',            '#16a34a', 6,  'aberto'),
  ('Pós Venda',                '#0ea5e9', 7,  'ganho'),
  ('Concluídos - Com Margem',  '#15803d', 8,  'ganho'),
  ('Concluídos - Sem Margem',  '#78716c', 9,  'perdido'),
  ('Sem Interesse',            '#6b7280', 10, 'perdido'),
  ('Sem Margem',               '#ef4444', 11, 'perdido'),
  ('SIAPE - Cargo Comissionado','#111827', 12, 'aberto'),
  ('CLT',                      '#78716c', 13, 'aberto')
) v(nome, cor, ordem, tipo)
where not exists (select 1 from public.wa_funil_etapas f where f.empresa_id = e.id);
