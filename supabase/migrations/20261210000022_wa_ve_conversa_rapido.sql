-- =====================================================================
-- Wisecred CRM — WhatsApp: regra "quem vê a conversa" rápida (10/12/2026)
-- Com 900 conversas e 21 mil mensagens, a regra rodava meu_usuario() e pode()
-- uma vez POR LINHA (~6 ms cada) e as telas passavam do tempo limite.
-- Agora o usuário é lido uma vez por consulta ((select public.wa_ctx())) e a
-- regra por linha só compara campos. Mesma regra da migração 0021.
-- Rodar DEPOIS de 20261210000021. Pode rodar mais de uma vez.
-- =====================================================================

-- Quem sou eu (uma vez por consulta)
create or replace function public.wa_ctx() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(public.meu_usuario(), '{}'::jsonb) || jsonb_build_object('_ver', public.pode('atendimento','ver'))
$$;

-- A regra por linha, recebendo o usuário já lido
create or replace function public.wa_ve_conv(c public.wa_conversas, u jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((u->>'_ver')::boolean, false)
     and u ? '_empresa' and c.empresa_id = (u->>'_empresa')::uuid
     and ( coalesce((u->>'master')::boolean,false) or coalesce((u->>'todasLojas')::boolean,false)
        or coalesce((u->>'todosClientes')::boolean,false)
        or c.atendente = u->>'login'
        or (u->>'login') = any(coalesce(c.participantes, '{}'))
        or (c.atendente is null and c.cliente_id is null and c.status <> 'encerrada')
        or (c.cliente_id is not null and public.ve_cliente(c.cliente_id)) )
$$;

-- Continua existindo para as funções que olham uma conversa só
create or replace function public.wa_ve_conversa(c public.wa_conversas) returns boolean
language sql stable security definer set search_path = public as $$
  select public.wa_ve_conv(c, public.wa_ctx())
$$;

drop policy if exists ver on public.wa_conversas;
create policy ver on public.wa_conversas for select to authenticated
  using (public.wa_ve_conv(wa_conversas, (select public.wa_ctx())));

drop policy if exists editar on public.wa_conversas;
create policy editar on public.wa_conversas for update to authenticated
  using (public.wa_ve_conv(wa_conversas, (select public.wa_ctx())) and (select public.pode('atendimento','editar')))
  with check (empresa_id = (select public.minha_empresa()));

drop policy if exists ver on public.wa_mensagens;
create policy ver on public.wa_mensagens for select to authenticated
  using (empresa_id = (select public.minha_empresa()) and exists (select 1 from public.wa_conversas c
         where c.id = wa_mensagens.conversa_id and public.wa_ve_conv(c, (select public.wa_ctx()))));

drop policy if exists ver on public.wa_notas;
create policy ver on public.wa_notas for select to authenticated
  using (empresa_id = (select public.minha_empresa()) and exists (select 1 from public.wa_conversas c
         where c.id = wa_notas.conversa_id and public.wa_ve_conv(c, (select public.wa_ctx()))));

drop policy if exists ver on public.wa_retornos;
create policy ver on public.wa_retornos for select to authenticated
  using (empresa_id = (select public.minha_empresa()) and exists (select 1 from public.wa_conversas c
         where c.id = wa_retornos.conversa_id and public.wa_ve_conv(c, (select public.wa_ctx()))));

drop policy if exists criar on public.wa_retornos;
create policy criar on public.wa_retornos for insert to authenticated
  with check (empresa_id = (select public.minha_empresa()) and (select public.pode('atendimento','ver'))
    and exists (select 1 from public.wa_conversas c where c.id = wa_retornos.conversa_id and c.empresa_id = wa_retornos.empresa_id
                and public.wa_ve_conv(c, (select public.wa_ctx()))));

drop policy if exists ver on public.wa_programadas;
create policy ver on public.wa_programadas for select to authenticated
  using (empresa_id = (select public.minha_empresa()) and exists (select 1 from public.wa_conversas c
         where c.id = wa_programadas.conversa_id and public.wa_ve_conv(c, (select public.wa_ctx()))));

drop policy if exists criar on public.wa_programadas;
create policy criar on public.wa_programadas for insert to authenticated
  with check (empresa_id = (select public.minha_empresa()) and (select public.pode('atendimento','criar')) and status = 'pendente'
    and criado_por = ((select public.meu_usuario())->>'login')
    and exists (select 1 from public.wa_conversas c where c.id = wa_programadas.conversa_id and c.empresa_id = wa_programadas.empresa_id
                and public.wa_ve_conv(c, (select public.wa_ctx()))));

do $$ begin
  if to_regclass('public.wa_tarefas') is not null then
    execute 'drop policy if exists ver on public.wa_tarefas';
    execute $p$create policy ver on public.wa_tarefas for select to authenticated
      using (empresa_id = (select public.minha_empresa()) and (select public.pode('atendimento','ver'))
        and (responsavel = ((select public.meu_usuario())->>'login') or criado_por = ((select public.meu_usuario())->>'login')
             or (select public.pode('atendimento','editar'))
             or (conversa_id is not null and exists (select 1 from public.wa_conversas c
                 where c.id = wa_tarefas.conversa_id and public.wa_ve_conv(c, (select public.wa_ctx()))))))$p$;
  end if;
end $$;
