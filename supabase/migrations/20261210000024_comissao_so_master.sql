-- =====================================================================
-- v0.9.39: comissão só para o usuário master, também no banco de dados
--
-- Antes, a tela escondia a comissão, mas qualquer usuário logado lia
-- recebimentos e % de comissão nas tabelas de convênio (e a cópia que
-- cada proposta guarda). Agora esses campos ficam em tabelas à parte,
-- que só o master lê:
--   tabelas_comissao   -> recebimentos, comissaoPerc, obsComissao
--   propostas_comissao -> recebimentos, comissaoPerc, comissoes,
--                         comissaoRecebida, dataComissao, estornos
-- Um gatilho separa esses campos em toda gravação, venha da tela, de
-- importação ou de SQL. A tela junta tudo de volta para quem é master.
-- Vendedor que cria proposta ou troca a tabela dela: o banco copia a
-- comissão da tabela escolhida, sem ela passar pelo navegador dele.
-- =====================================================================

do $$
declare t text;
begin
  foreach t in array array['tabelas_comissao','propostas_comissao'] loop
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
    execute format('drop policy if exists ver on public.%I', t);
    execute format('drop policy if exists criar on public.%I', t);
    execute format('drop policy if exists editar on public.%I', t);
    execute format('drop policy if exists excluir on public.%I', t);
    execute format('create policy ver on public.%I for select to authenticated using (empresa_id = public.minha_empresa() and public.sou_master())', t);
    execute format('create policy criar on public.%I for insert to authenticated with check (empresa_id = public.minha_empresa() and public.sou_master())', t);
    execute format('create policy editar on public.%I for update to authenticated using (empresa_id = public.minha_empresa() and public.sou_master()) with check (empresa_id = public.minha_empresa())', t);
    execute format('create policy excluir on public.%I for delete to authenticated using (empresa_id = public.minha_empresa() and public.sou_master())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop trigger if exists carimbar on public.%I', t);
    execute format('create trigger carimbar before insert or update on public.%I for each row execute function public.carimbar()', t);
    execute format('drop trigger if exists auditar on public.%I', t);
    execute format('create trigger auditar after insert or update or delete on public.%I for each row execute function public.auditar()', t);
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
      begin execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null; end;
    end if;
  end loop;
end $$;

-- Separa os campos de comissão antes de gravar tabelas e propostas
create or replace function public.separar_comissao() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  chaves text[];
  pega jsonb := '{}'::jsonb;
  k text;
  -- SQL direto, importação pelo servidor ou função com service_role
  servidor boolean := coalesce(auth.role(), '') not in ('authenticated', 'anon');
  confiavel boolean;
  tid text; tc jsonb; tb jsonb; recs jsonb;
begin
  if tg_table_name = 'tabelas' then
    chaves := array['recebimentos','comissaoPerc','obsComissao'];
  else
    chaves := array['recebimentos','comissaoPerc','comissoes','comissaoRecebida','dataComissao','estornos'];
  end if;
  foreach k in array chaves loop
    if new.data ? k then pega := pega || jsonb_build_object(k, new.data -> k); end if;
  end loop;
  new.data := new.data - chaves;
  confiavel := servidor or public.sou_master();

  if confiavel and pega <> '{}'::jsonb then
    -- Master (ou o servidor) mandou os valores: valem como estão
    execute format('insert into public.%I (empresa_id, id, data) values ($1, $2, $3)
                    on conflict (empresa_id, id) do update set data = public.%I.data || excluded.data',
                   tg_table_name || '_comissao', tg_table_name || '_comissao')
      using new.empresa_id, new.id, pega;
  elsif tg_table_name = 'propostas' then
    -- Quem não é master não define comissão: o banco copia da tabela escolhida
    tid := coalesce(new.data ->> 'tabelaId', '');
    if tid <> '' and (tg_op = 'INSERT' or tid is distinct from coalesce(old.data ->> 'tabelaId', '')) then
      select data into tc from public.tabelas_comissao where empresa_id = new.empresa_id and id = tid;
      select data into tb from public.tabelas where empresa_id = new.empresa_id and id = tid;
      tc := coalesce(tc, '{}'::jsonb);
      if jsonb_typeof(tc -> 'recebimentos') = 'array' and jsonb_array_length(tc -> 'recebimentos') > 0 then
        recs := tc -> 'recebimentos';
      elsif coalesce((tc ->> 'comissaoPerc')::numeric, 0) <> 0 then
        recs := jsonb_build_array(jsonb_build_object('nome', 'Comissão', 'fixo', 0, 'perc', (tc ->> 'comissaoPerc')::numeric,
                                                     'base', coalesce(tb ->> 'base', 'financiado'), 'repasses', '[]'::jsonb));
      else
        recs := '[]'::jsonb;
      end if;
      insert into public.propostas_comissao (empresa_id, id, data)
      values (new.empresa_id, new.id, jsonb_build_object('recebimentos', recs, 'comissaoPerc', coalesce(tc -> 'comissaoPerc', '0'::jsonb)))
      on conflict (empresa_id, id) do update set data = public.propostas_comissao.data || excluded.data;
    end if;
  end if;
  return new;
end $$;

create or replace function public.apagar_comissao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  execute format('delete from public.%I where empresa_id = $1 and id = $2', tg_table_name || '_comissao')
    using old.empresa_id, old.id;
  return old;
end $$;

-- "separar_comissao" roda depois de "carimbar" (ordem alfabética), já com a empresa preenchida
drop trigger if exists separar_comissao on public.tabelas;
create trigger separar_comissao before insert or update on public.tabelas for each row execute function public.separar_comissao();
drop trigger if exists separar_comissao on public.propostas;
create trigger separar_comissao before insert or update on public.propostas for each row execute function public.separar_comissao();
drop trigger if exists apagar_comissao on public.tabelas;
create trigger apagar_comissao after delete on public.tabelas for each row execute function public.apagar_comissao();
drop trigger if exists apagar_comissao on public.propostas;
create trigger apagar_comissao after delete on public.propostas for each row execute function public.apagar_comissao();

-- Move a comissão que já estava gravada (o gatilho separa ao regravar)
update public.tabelas set data = data
 where data ?| array['recebimentos','comissaoPerc','obsComissao'];
update public.propostas set data = data
 where data ?| array['recebimentos','comissaoPerc','comissoes','comissaoRecebida','dataComissao','estornos'];
