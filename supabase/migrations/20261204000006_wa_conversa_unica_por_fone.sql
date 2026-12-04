-- =====================================================================
-- Wisecred CRM — WhatsApp: uma conversa só por cliente, com ou sem o 9
-- (04/12/2026). A Meta às vezes manda o celular sem o 9 (553599998888) e o
-- envio pelo CRM usa com o 9 (5535999998888). Antes isso abria duas conversas.
--  1) Junta as conversas duplicadas que já existem (mensagens e notas vão
--     para a conversa que recebeu a última mensagem do cliente).
--  2) Webhook e envio passam a achar a conversa pelo DDD + últimos 8 dígitos.
--  3) Índice único impede duplicar de novo.
-- Rodar DEPOIS de 20261204000005. Pode rodar mais de uma vez.
-- =====================================================================

-- 1) Juntar duplicadas
do $$
declare g record; fica uuid; sai uuid;
begin
  for g in select conta_id, public.wa_chave_fone(wa_id) chave from public.wa_conversas
            group by 1, 2 having count(*) > 1 loop
    select id into fica from public.wa_conversas
     where conta_id = g.conta_id and public.wa_chave_fone(wa_id) = g.chave
     order by ultima_entrada_em desc nulls last, ultima_msg_em desc nulls last limit 1;
    for sai in select id from public.wa_conversas
                where conta_id = g.conta_id and public.wa_chave_fone(wa_id) = g.chave and id <> fica loop
      update public.wa_mensagens set conversa_id = fica where conversa_id = sai;
      if to_regclass('public.wa_notas') is not null then
        execute 'update public.wa_notas set conversa_id = $1 where conversa_id = $2' using fica, sai;
      end if;
      update public.wa_conversas f set
        cliente_id   = coalesce(f.cliente_id, o.cliente_id),
        proposta_id  = coalesce(f.proposta_id, o.proposta_id),
        atendente    = coalesce(f.atendente, o.atendente),
        etiquetas    = (select coalesce(array_agg(distinct e), '{}') from unnest(f.etiquetas || o.etiquetas) e),
        nome_contato = coalesce(f.nome_contato, o.nome_contato),
        ultima_msg_em = greatest(f.ultima_msg_em, o.ultima_msg_em),
        optin_em     = coalesce(f.optin_em, o.optin_em),
        optout_em    = coalesce(f.optout_em, o.optout_em)
      from public.wa_conversas o where f.id = fica and o.id = sai;
      delete from public.wa_conversas where id = sai;
    end loop;
  end loop;
end $$;

-- 2) Funções
create or replace function public.wa_processar_webhook(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ent jsonb; ch jsonb; v jsonb; m jsonb; s jsonb; ct jsonb;
  conta public.wa_contas%rowtype; conv uuid; msg uuid; nome text; txt text; quando timestamptz; fone_conv text;
  midias jsonb := '[]'::jsonb; tipo text; ordem jsonb := '{"enviando":0,"sent":1,"delivered":2,"read":3,"failed":4}';
begin
  insert into public.wa_webhook_log (payload) values (payload);

  for ent in select * from jsonb_array_elements(coalesce(payload->'entry','[]')) loop
    for ch in select * from jsonb_array_elements(coalesce(ent->'changes','[]')) loop
      continue when ch->>'field' <> 'messages';
      v := ch->'value';
      select * into conta from public.wa_contas where phone_number_id = v->'metadata'->>'phone_number_id' and ativa;
      continue when conta.id is null;   -- número não cadastrado em nenhuma empresa: ignora

      -- Mensagens recebidas
      for m in select * from jsonb_array_elements(coalesce(v->'messages','[]')) loop
        nome := null;
        for ct in select * from jsonb_array_elements(coalesce(v->'contacts','[]')) loop
          if ct->>'wa_id' = m->>'from' then nome := ct->'profile'->>'name'; end if;
        end loop;
        txt := public.wa_texto_msg(m);
        tipo := m->>'type';
        quando := to_timestamp(coalesce((m->>'timestamp')::bigint, extract(epoch from now())::bigint));

        -- Mesmo cliente com ou sem o 9 do celular = mesma conversa
        select c2.wa_id into fone_conv from public.wa_conversas c2
         where c2.conta_id = conta.id and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(m->>'from')
         order by (c2.wa_id = m->>'from') desc, c2.ultima_msg_em desc nulls last limit 1;
        insert into public.wa_conversas (empresa_id, conta_id, wa_id, nome_contato, cliente_id, ultima_msg_em, ultima_msg_texto,
                                         ultima_entrada_em, nao_lidas, optin_em, optin_origem)
        values (conta.empresa_id, conta.id, coalesce(fone_conv, m->>'from'), nome, public.wa_achar_cliente(conta.empresa_id, m->>'from'),
                quando, left(txt, 200), quando, 1, quando, 'cliente iniciou conversa')
        on conflict (conta_id, wa_id) do update set
          wa_id             = m->>'from',   -- passa a usar o número no formato que a Meta manda
          nome_contato      = coalesce(excluded.nome_contato, wa_conversas.nome_contato),
          cliente_id        = coalesce(wa_conversas.cliente_id, excluded.cliente_id),
          ultima_msg_em     = greatest(wa_conversas.ultima_msg_em, excluded.ultima_msg_em),
          ultima_msg_texto  = excluded.ultima_msg_texto,
          ultima_entrada_em = greatest(wa_conversas.ultima_entrada_em, excluded.ultima_entrada_em),
          nao_lidas         = wa_conversas.nao_lidas + 1,
          status            = case when wa_conversas.status = 'encerrada' then 'aberta' else wa_conversas.status end
        returning id into conv;

        insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, midia, responde_a, status, criado_em)
        values (conta.empresa_id, conv, m->>'id', 'entrada', tipo, txt,
                case when tipo in ('image','video','audio','document','sticker') then
                  jsonb_build_object('id', m->tipo->>'id', 'mime', m->tipo->>'mime_type', 'nome', m->tipo->>'filename') end,
                m->'context'->>'id', 'recebida', quando)
        on conflict (wamid) do nothing
        returning id into msg;

        if msg is null then   -- a Meta reenviou a mesma mensagem: desfaz a contagem
          update public.wa_conversas set nao_lidas = greatest(nao_lidas - 1, 0) where id = conv;
          continue;
        end if;

        -- Opt-out (LGPD): cliente pediu para sair
        if tipo = 'text' and upper(trim(unaccent_simples(txt))) in ('SAIR','PARAR','STOP','CANCELAR MENSAGENS','NAO QUERO MAIS') then
          update public.wa_conversas set optout_em = now() where id = conv;
        end if;

        if tipo in ('image','video','audio','document','sticker') then
          midias := midias || jsonb_build_object('mensagem_id', msg, 'media_id', m->tipo->>'id', 'mime', m->tipo->>'mime_type',
                     'phone_number_id', conta.phone_number_id, 'empresa_id', conta.empresa_id, 'conversa_id', conv);
        end if;
      end loop;

      -- Status das mensagens enviadas (sent, delivered, read, failed)
      for s in select * from jsonb_array_elements(coalesce(v->'statuses','[]')) loop
        update public.wa_mensagens set
          status    = s->>'status',
          status_em = to_timestamp((s->>'timestamp')::bigint),
          erro      = case when s->>'status' = 'failed' then s->'errors' else erro end
        where wamid = s->>'id' and empresa_id = conta.empresa_id
          and coalesce((ordem->>(s->>'status'))::int, 0) > coalesce((ordem->>status)::int, -1);
      end loop;
    end loop;
  end loop;
  return midias;
end $$;

create or replace function public.wa_preparar_envio(
  p_conversa uuid, p_tipo text, p_texto text default null, p_template jsonb default null,
  p_conta uuid default null, p_telefone text default null, p_cliente text default null, p_responde_a text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); c public.wa_conversas%rowtype; ct public.wa_contas%rowtype; msg uuid; para text;
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not public.pode('atendimento','criar') then raise exception 'Seu grupo de acesso não permite enviar mensagens.'; end if;
  if p_tipo not in ('text','template') then raise exception 'Tipo de envio inválido.'; end if;

  if p_conversa is null then
    if p_tipo <> 'template' then raise exception 'Para iniciar uma conversa, a Meta exige um modelo aprovado.'; end if;
    select * into ct from public.wa_contas where id = p_conta and empresa_id = (u->>'_empresa')::uuid and ativa;
    if ct.id is null then raise exception 'Número de WhatsApp da empresa não encontrado.'; end if;
    para := regexp_replace(coalesce(p_telefone,''), '\D', '', 'g');
    if length(para) in (10,11) then para := '55' || para; end if;
    if length(para) < 12 then raise exception 'Telefone inválido.'; end if;
    if p_cliente is not null and not public.ve_cliente(p_cliente) then raise exception 'Você não tem acesso a este cliente.'; end if;
    -- Se já existe conversa com esse número (com ou sem o 9), usa a mesma
    para := coalesce((select c2.wa_id from public.wa_conversas c2 where c2.conta_id = ct.id
                       and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(para)
                     order by c2.ultima_msg_em desc nulls last limit 1), para);
    insert into public.wa_conversas (empresa_id, conta_id, wa_id, cliente_id, atendente)
    values (ct.empresa_id, ct.id, para, p_cliente, u->>'login')
    on conflict (conta_id, wa_id) do update set cliente_id = coalesce(wa_conversas.cliente_id, excluded.cliente_id)
    returning * into c;
  else
    select * into c from public.wa_conversas where id = p_conversa;
    select * into ct from public.wa_contas where id = c.conta_id;
  end if;

  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if not ct.ativa then raise exception 'Este número de WhatsApp está desativado.'; end if;
  if c.optout_em is not null then raise exception 'O cliente pediu para não receber mensagens (opt-out). Envio bloqueado.'; end if;
  if p_tipo = 'text' and not public.wa_janela_aberta(c) then
    raise exception 'Passaram 24h desde a última mensagem do cliente. Use um modelo aprovado para retomar a conversa.';
  end if;
  if p_tipo = 'text' and coalesce(trim(p_texto),'') = '' then raise exception 'Mensagem vazia.'; end if;
  if p_tipo = 'template' and coalesce(p_template->>'nome','') = '' then raise exception 'Escolha o modelo.'; end if;

  insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, template, responde_a, status, enviado_por)
  values (c.empresa_id, c.id, 'saida', p_tipo, coalesce(p_texto, '[modelo] ' || (p_template->>'nome')), p_template, p_responde_a,
          'enviando', u->>'login')
  returning id into msg;

  update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(coalesce(p_texto, '[modelo] ' || (p_template->>'nome')), 200),
         atendente = coalesce(atendente, u->>'login'), status = case when status = 'encerrada' then 'aberta' else status end
   where id = c.id;

  return jsonb_build_object('mensagem_id', msg, 'conversa_id', c.id, 'phone_number_id', ct.phone_number_id, 'para', c.wa_id);
end $$;

-- 3) Não deixa duplicar de novo
create unique index if not exists wa_conversas_chave_uk on public.wa_conversas (conta_id, public.wa_chave_fone(wa_id));
