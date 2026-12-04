-- =====================================================================
-- Wisecred CRM — Conversas: mensagens programadas (04/12/2026)
-- Rodar DEPOIS de 20261204000007. Pode rodar mais de uma vez.
--  * wa_programadas: mensagem (texto ou modelo) para sair sozinha numa data/hora.
--  * A cada minuto o agendador do banco (pg_cron) chama a Edge Function
--    whatsapp-programadas, que envia as vencidas pela Meta.
--  * Texto livre só sai se a janela de 24h estiver aberta na hora do envio;
--    senão a programada fica como "falhou" e a tela avisa.
-- =====================================================================

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.wa_programadas (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  conversa_id  uuid not null references public.wa_conversas(id) on delete cascade,
  quando       timestamptz not null,
  tipo         text not null default 'text' check (tipo in ('text','template')),
  texto        text,
  template     jsonb,                                   -- {nome, idioma, variaveis}
  criado_por   text not null default (public.meu_usuario()->>'login'),
  criado_em    timestamptz not null default now(),
  status       text not null default 'pendente' check (status in ('pendente','enviando','enviada','falhou')),
  tentou_em    timestamptz,
  enviada_em   timestamptz,
  erro         text,
  mensagem_id  uuid references public.wa_mensagens(id) on delete set null,
  check (case when tipo = 'text' then length(trim(coalesce(texto,''))) > 0 else coalesce(template->>'nome','') <> '' end)
);
create index if not exists wa_programadas_pend_idx on public.wa_programadas (quando) where status = 'pendente';
create index if not exists wa_programadas_conv_idx on public.wa_programadas (conversa_id);
alter table public.wa_programadas enable row level security;

drop policy if exists ver on public.wa_programadas;
create policy ver on public.wa_programadas for select to authenticated using (
  empresa_id = public.minha_empresa()
  and exists (select 1 from public.wa_conversas c where c.id = conversa_id and public.wa_ve_conversa(c)));
drop policy if exists criar on public.wa_programadas;
create policy criar on public.wa_programadas for insert to authenticated with check (
  empresa_id = public.minha_empresa() and public.pode('atendimento','criar') and status = 'pendente'
  and criado_por = public.meu_usuario()->>'login'
  and exists (select 1 from public.wa_conversas c where c.id = conversa_id and c.empresa_id = wa_programadas.empresa_id and public.wa_ve_conversa(c)));
drop policy if exists apagar on public.wa_programadas;   -- cancelar (pendente) ou limpar aviso de falha
create policy apagar on public.wa_programadas for delete to authenticated
  using (empresa_id = public.minha_empresa() and status in ('pendente','falhou')
         and (criado_por = public.meu_usuario()->>'login' or public.sou_master()));

revoke all on public.wa_programadas from authenticated;
grant select, insert, delete on public.wa_programadas to authenticated;

-- Servidor: pega as vencidas, prepara a mensagem e devolve o que enviar.
-- Mesmas regras do envio pela tela (conta ativa, opt-out, janela de 24h).
create or replace function public.wa_pegar_programadas(p_limite int default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.wa_programadas%rowtype; c public.wa_conversas%rowtype; ct public.wa_contas%rowtype;
        msg uuid; txt text; err text; saida jsonb := '[]'::jsonb;
begin
  -- envio que travou no meio (função caiu) vira falha
  update public.wa_programadas set status = 'falhou', erro = 'O envio não foi confirmado. Confira a conversa antes de reenviar.'
   where status = 'enviando' and tentou_em < now() - interval '10 minutes';

  for p in select * from public.wa_programadas where status = 'pendente' and quando <= now()
            order by quando limit p_limite for update skip locked loop
    err := null;
    select * into c from public.wa_conversas where id = p.conversa_id;
    select * into ct from public.wa_contas where id = c.conta_id;
    if ct.id is null or not ct.ativa then err := 'O número de WhatsApp da empresa está desativado.';
    elsif c.optout_em is not null then err := 'O cliente pediu para não receber mensagens (opt-out).';
    elsif p.tipo = 'text' and not public.wa_janela_aberta(c) then err := 'Passaram 24h desde a última mensagem do cliente. Programe um modelo aprovado.';
    end if;
    if err is not null then
      update public.wa_programadas set status = 'falhou', erro = err, tentou_em = now() where id = p.id;
      continue;
    end if;

    txt := coalesce(nullif(trim(p.texto),''), '[modelo] ' || (p.template->>'nome'));
    insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, template, status, enviado_por)
    values (c.empresa_id, c.id, 'saida', p.tipo, txt, p.template, 'enviando', p.criado_por)
    returning id into msg;
    update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(txt, 200),
           atendente = coalesce(atendente, p.criado_por), status = case when status = 'encerrada' then 'aberta' else status end
     where id = c.id;
    update public.wa_programadas set status = 'enviando', tentou_em = now(), mensagem_id = msg where id = p.id;

    saida := saida || jsonb_build_object('programada_id', p.id, 'mensagem_id', msg, 'phone_number_id', ct.phone_number_id,
                                         'para', c.wa_id, 'tipo', p.tipo, 'texto', p.texto, 'template', p.template);
  end loop;
  return saida;
end $$;

create or replace function public.wa_programada_resultado(p_programada uuid, p_erro text default null) returns void
language sql security definer set search_path = public as $$
  update public.wa_programadas set status = case when p_erro is null then 'enviada' else 'falhou' end,
         enviada_em = case when p_erro is null then now() end, erro = p_erro
   where id = p_programada and status = 'enviando'
$$;

-- Chave que o agendador manda para a Edge Function (gerada aqui, fica no cofre)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'wa_cron_chave') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'wa_cron_chave', 'Chave do agendador das mensagens programadas');
  end if;
end $$;
create or replace function public.wa_cron_chave() returns text
language sql stable security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'wa_cron_chave'
$$;

revoke all on function public.wa_pegar_programadas(int), public.wa_programada_resultado(uuid,text), public.wa_cron_chave() from public, anon, authenticated;
grant execute on function public.wa_pegar_programadas(int), public.wa_programada_resultado(uuid,text), public.wa_cron_chave() to service_role;
grant select on public.wa_programadas to service_role;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_programadas; exception when others then null; end;
end $$;

-- Agendador: a cada minuto, só chama a função se houver programada vencida
do $$ begin
  perform cron.unschedule('wa-programadas') where exists (select 1 from cron.job where jobname = 'wa-programadas');
end $$;
select cron.schedule('wa-programadas', '* * * * *', $job$
  select net.http_post(
    url := 'https://ctnlovvqwnuyntavspux.supabase.co/functions/v1/whatsapp-programadas',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', public.wa_cron_chave()),
    body := '{}'::jsonb)
  where exists (select 1 from public.wa_programadas where status = 'pendente' and quando <= now())
$job$);
