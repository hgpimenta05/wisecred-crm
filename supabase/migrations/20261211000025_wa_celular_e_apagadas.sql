-- v0.9.45: mensagens do celular e mensagens apagadas (WhatsApp por QR Code)
--  1) wa_mensagens.apagada_em: quando alguém apaga a mensagem no WhatsApp, ela continua no CRM com o aviso.
--  2) wa_qr_saida: grava o que saiu pelo próprio celular (texto, foto, áudio, vídeo, documento, figurinha),
--     criando a conversa quando ela ainda não existe no CRM (antes essa mensagem se perdia).
--  3) wa_qr_apagada: marca a mensagem como apagada, sem apagar nada.

alter table public.wa_mensagens add column if not exists apagada_em timestamptz;

create or replace function public.wa_qr_saida(p_pn text, p_fone text, p_lid text, p_wamid text, p_tipo text,
  p_texto text, p_midia jsonb, p_ts bigint, p_responde_a text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  conta public.wa_contas%rowtype; conv uuid; fone_conv text; msg uuid; quando timestamptz; txt text; resumo text;
begin
  select * into conta from public.wa_contas where phone_number_id = p_pn and ativa;
  if conta.id is null or coalesce(p_fone, '') = '' or coalesce(p_wamid, '') = '' then return null; end if;
  if exists (select 1 from public.wa_mensagens where wamid = p_wamid) then return null; end if;
  quando := least(now(), to_timestamp(coalesce(p_ts, extract(epoch from now())::bigint)));
  txt := coalesce(p_texto, '');
  resumo := left(coalesce(nullif(txt, ''), case p_tipo when 'image' then '📷 Foto' when 'video' then '🎬 Vídeo' when 'audio' then '🎤 Áudio'
            when 'document' then '📄 ' || coalesce(p_midia->>'nome', 'Documento') when 'sticker' then 'Figurinha' else 'mensagem' end), 200);

  select c2.wa_id into fone_conv from public.wa_conversas c2
   where c2.conta_id = conta.id and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(p_fone)
   order by (c2.wa_id = p_fone) desc, c2.ultima_msg_em desc nulls last limit 1;
  if fone_conv is null then
    -- Conversa começada pelo celular: entra encerrada (sem robô); reabre sozinha quando o cliente responder
    insert into public.wa_conversas (empresa_id, conta_id, wa_id, wa_lid, cliente_id, status, ultima_msg_em, ultima_msg_texto,
                                     nao_lidas, encerrada_em, encerrada_por, motivo_encerramento, criado_em)
    values (conta.empresa_id, conta.id, p_fone, nullif(p_lid, ''),
            case when p_fone like '%@lid' then null else public.wa_achar_cliente(conta.empresa_id, p_fone) end,
            'encerrada', quando, resumo, 0, now(), 'sistema', 'Mensagem enviada pelo celular', quando)
    on conflict do nothing
    returning id into conv;
    if conv is null then
      select id into conv from public.wa_conversas where conta_id = conta.id and public.wa_chave_fone(wa_id) = public.wa_chave_fone(p_fone) limit 1;
    end if;
  else
    select id into conv from public.wa_conversas where conta_id = conta.id and wa_id = fone_conv;
  end if;
  if conv is null then return null; end if;

  insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, midia, responde_a, status, enviado_por, criado_em)
  values (conta.empresa_id, conv, p_wamid, 'saida', coalesce(nullif(p_tipo, ''), 'text'), txt, p_midia, nullif(p_responde_a, ''), 'sent', 'celular', quando)
  on conflict (wamid) do nothing
  returning id into msg;
  if msg is null then return null; end if;

  update public.wa_conversas set
    ultima_msg_texto = case when ultima_msg_em is null or quando >= ultima_msg_em then resumo else ultima_msg_texto end,
    ultima_msg_em    = greatest(coalesce(ultima_msg_em, quando), quando)
  where id = conv;
  return jsonb_build_object('mensagem_id', msg, 'conversa_id', conv, 'empresa_id', conta.empresa_id);
end $$;

create or replace function public.wa_qr_apagada(p_pn text, p_wamid text) returns void
language sql security definer set search_path = public as $$
  update public.wa_mensagens m set apagada_em = now()
    from public.wa_contas c
   where c.phone_number_id = p_pn and m.empresa_id = c.empresa_id and m.wamid = p_wamid and m.apagada_em is null
$$;

revoke all on function public.wa_qr_saida(text,text,text,text,text,text,jsonb,bigint,text) from public, anon, authenticated;
grant execute on function public.wa_qr_saida(text,text,text,text,text,text,jsonb,bigint,text) to service_role;
revoke all on function public.wa_qr_apagada(text,text) from public, anon, authenticated;
grant execute on function public.wa_qr_apagada(text,text) to service_role;
