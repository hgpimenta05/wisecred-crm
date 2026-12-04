-- =====================================================================
-- Wisecred CRM — Documentos do WhatsApp vão sozinhos para a ficha (04/12/2026)
-- Rodar DEPOIS de 20261204000009. Pode rodar mais de uma vez.
--  * Foto ou documento (PDF etc.) que o cliente manda pelo WhatsApp é copiado
--    para a pasta "Recebidos pelo WhatsApp" da ficha dele (tabela documentos,
--    bucket documentos), se a conversa estiver ligada a um cliente.
--  * Quando a conversa é ligada a um cliente depois, os arquivos que ele já
--    tinha mandado também vão.
--  * Quem copia é a Edge Function whatsapp-docs, chamada a cada minuto pelo
--    agendador só quando há arquivo esperando.
--  * wa_mensagens.midia.doc_id marca o que já foi copiado ('-' = não deu).
-- =====================================================================

create index if not exists wa_mensagens_doc_pend_idx on public.wa_mensagens (conversa_id)
  where direcao = 'entrada' and tipo in ('image','document') and midia ? 'caminho' and not (midia ? 'doc_id');

create or replace function public.wa_docs_pendentes(p_limite int default 20) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select m.id as mensagem_id, m.empresa_id, c.cliente_id, m.midia->>'caminho' as caminho, m.midia->>'mime' as mime,
           m.midia->>'nome' as nome, m.tipo, m.criado_em
      from public.wa_mensagens m join public.wa_conversas c on c.id = m.conversa_id
     where m.direcao = 'entrada' and m.tipo in ('image','document') and m.midia ? 'caminho' and not (m.midia ? 'doc_id')
       and c.cliente_id is not null
     order by m.criado_em limit p_limite) x
$$;

-- Registra o arquivo na ficha do cliente (mesmo formato que a tela do CRM usa)
create or replace function public.wa_doc_registrar(p_mensagem uuid, p_cliente text, p_caminho text, p_nome text, p_tipo text, p_tamanho bigint)
returns text language plpgsql security definer set search_path = public as $$
declare m public.wa_mensagens%rowtype; did text;
begin
  select * into m from public.wa_mensagens where id = p_mensagem;
  if m.id is null or m.midia ? 'doc_id' then return null; end if;
  if p_caminho is null then   -- não deu para copiar: não tenta de novo
    update public.wa_mensagens set midia = midia || jsonb_build_object('doc_id', '-') where id = m.id;
    return null;
  end if;
  did := 'wa' || replace(m.id::text, '-', '');
  insert into public.documentos (empresa_id, id, data)
  values (m.empresa_id, did, jsonb_build_object(
    'id', did, 'clienteId', p_cliente, 'propostaId', '', 'pasta', 'Recebidos pelo WhatsApp',
    'nome', p_nome, 'storagePath', p_caminho, 'tipo', p_tipo, 'tamanho', p_tamanho,
    'enviadoEm', m.criado_em, 'enviadoPor', 'Cliente pelo WhatsApp', 'origem', 'whatsapp', 'mensagemId', m.id))
  on conflict (empresa_id, id) do nothing;
  update public.wa_mensagens set midia = midia || jsonb_build_object('doc_id', did) where id = m.id;
  return did;
end $$;

revoke all on function public.wa_docs_pendentes(int), public.wa_doc_registrar(uuid,text,text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.wa_docs_pendentes(int), public.wa_doc_registrar(uuid,text,text,text,text,bigint) to service_role;

-- Agendador: a cada minuto, só chama se houver arquivo esperando
do $$ begin
  perform cron.unschedule('wa-docs') where exists (select 1 from cron.job where jobname = 'wa-docs');
end $$;
select cron.schedule('wa-docs', '* * * * *', $job$
  select net.http_post(
    url := 'https://ctnlovvqwnuyntavspux.supabase.co/functions/v1/whatsapp-docs',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', public.wa_cron_chave()),
    body := '{}'::jsonb)
  where exists (select 1 from public.wa_mensagens m join public.wa_conversas c on c.id = m.conversa_id
                 where m.direcao = 'entrada' and m.tipo in ('image','document') and m.midia ? 'caminho'
                   and not (m.midia ? 'doc_id') and c.cliente_id is not null)
$job$);
