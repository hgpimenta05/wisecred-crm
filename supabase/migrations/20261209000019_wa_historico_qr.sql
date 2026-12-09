-- Importa o histórico de conversas que já estava no celular do número por QR Code.
-- Pode rodar mais de uma vez. As conversas entram ENCERRADAS e sem mensagens não lidas,
-- e nada aqui dispara resposta automática (fora do horário, triagem, distribuição ou robô).
--
-- p_itens: [{ fone, nome, id, dir ('entrada'|'saida'), tipo, texto, ts (segundos) }, ...]
create or replace function public.wa_importar_historico(p_pn text, p_itens jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  conta public.wa_contas%rowtype; it jsonb; conv uuid; fone_conv text; quando timestamptz; txt text;
  novas integer := 0; dir text; msg uuid;
begin
  select * into conta from public.wa_contas where phone_number_id = p_pn and ativa;
  if conta.id is null then return 0; end if;

  for it in select * from jsonb_array_elements(coalesce(p_itens, '[]')) loop
    continue when coalesce(it->>'fone', '') = '' or coalesce(it->>'id', '') = '';
    dir := case when it->>'dir' = 'saida' then 'saida' else 'entrada' end;
    txt := coalesce(it->>'texto', '');
    quando := to_timestamp(coalesce(nullif(it->>'ts', '')::bigint, extract(epoch from now())::bigint));

    select c2.wa_id into fone_conv from public.wa_conversas c2
     where c2.conta_id = conta.id and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(it->>'fone')
     order by (c2.wa_id = it->>'fone') desc, c2.ultima_msg_em desc nulls last limit 1;

    if fone_conv is null then
      insert into public.wa_conversas (empresa_id, conta_id, wa_id, nome_contato, cliente_id, status, ultima_msg_em, ultima_msg_texto,
                                       ultima_entrada_em, nao_lidas, optin_em, optin_origem, encerrada_em, encerrada_por, motivo_encerramento, criado_em)
      values (conta.empresa_id, conta.id, it->>'fone', case when dir = 'entrada' then nullif(it->>'nome', '') end,
              public.wa_achar_cliente(conta.empresa_id, it->>'fone'), 'encerrada', quando, left(txt, 200),
              case when dir = 'entrada' then quando end, 0, quando, 'histórico do celular', now(), 'sistema', 'Histórico importado do celular', quando)
      on conflict (conta_id, wa_id) do nothing
      returning id into conv;
      if conv is null then select id into conv from public.wa_conversas where conta_id = conta.id and wa_id = it->>'fone'; end if;
    else
      select id into conv from public.wa_conversas where conta_id = conta.id and wa_id = fone_conv;
    end if;
    continue when conv is null;

    insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, status, enviado_por, criado_em)
    values (conta.empresa_id, conv, it->>'id', dir, 'text', txt,
            case when dir = 'entrada' then 'recebida' else 'read' end, case when dir = 'saida' then 'celular' end, quando)
    on conflict (wamid) do nothing
    returning id into msg;
    continue when msg is null;
    novas := novas + 1;

    -- Atualiza o resumo da conversa só se esta mensagem for a mais nova (não mexe em status nem em não lidas)
    update public.wa_conversas set
      ultima_msg_texto  = case when ultima_msg_em is null or quando >= ultima_msg_em then left(txt, 200) else ultima_msg_texto end,
      ultima_msg_em     = greatest(coalesce(ultima_msg_em, quando), quando),
      ultima_entrada_em = case when dir = 'entrada' then greatest(coalesce(ultima_entrada_em, quando), quando) else ultima_entrada_em end,
      nome_contato      = coalesce(nome_contato, case when dir = 'entrada' then nullif(it->>'nome', '') end),
      criado_em         = case when status = 'encerrada' and motivo_encerramento = 'Histórico importado do celular' then least(criado_em, quando) else criado_em end
    where id = conv;
  end loop;
  return novas;
end $$;
revoke all on function public.wa_importar_historico(text, jsonb) from public, anon, authenticated;
grant execute on function public.wa_importar_historico(text, jsonb) to service_role;
