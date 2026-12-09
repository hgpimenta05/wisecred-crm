-- Figurinhas da empresa: quem atende salva e a equipe inteira vê e envia. Pode rodar mais de uma vez.
-- Arquivo no bucket whatsapp em <empresa>/figurinhas/<id>.webp (WebP 512x512, como o WhatsApp pede).
create table if not exists public.wa_figurinhas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  caminho     text not null unique,
  nome        text,
  criado_por  text default (public.meu_usuario()->>'login'),
  criado_em   timestamptz not null default now(),
  check (caminho like empresa_id::text || '/figurinhas/%')
);
alter table public.wa_figurinhas enable row level security;
drop policy if exists ver on public.wa_figurinhas;
create policy ver on public.wa_figurinhas for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists criar on public.wa_figurinhas;
create policy criar on public.wa_figurinhas for insert to authenticated
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','criar'));
drop policy if exists apagar on public.wa_figurinhas;
create policy apagar on public.wa_figurinhas for delete to authenticated
  using (empresa_id = public.minha_empresa() and (criado_por = public.meu_usuario()->>'login' or public.pode('atendimento','editar')));
grant select, insert, delete on public.wa_figurinhas to authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    execute 'drop policy if exists wa_subir_figurinha on storage.objects';
    execute $p$create policy wa_subir_figurinha on storage.objects for insert to authenticated
             with check (bucket_id = 'whatsapp' and (storage.foldername(name))[1] = public.minha_empresa()::text
                         and (storage.foldername(name))[2] = 'figurinhas' and public.pode('atendimento','criar'))$p$;
    execute 'drop policy if exists wa_apagar_figurinha on storage.objects';
    execute $p$create policy wa_apagar_figurinha on storage.objects for delete to authenticated
             using (bucket_id = 'whatsapp' and (storage.foldername(name))[1] = public.minha_empresa()::text
                    and (storage.foldername(name))[2] = 'figurinhas' and public.pode('atendimento','criar'))$p$;
  end if;
end $$;

-- WebP vai como figurinha
create or replace function public.wa_tipo_midia(p_mime text) returns text
language sql immutable as $$
  select case
    when lower(p_mime) in ('image/jpeg','image/png') then 'image'
    when lower(p_mime) = 'image/webp' then 'sticker'
    when lower(p_mime) in ('video/mp4','video/3gpp') then 'video'
    when lower(p_mime) in ('audio/aac','audio/mp4','audio/mpeg','audio/amr','audio/ogg','audio/x-m4a','audio/mp3') then 'audio'
    else 'document' end
$$;

-- Envio aceita arquivo da pasta de figurinhas
create or replace function public.wa_preparar_midia(p_conversa uuid, p_midia jsonb, p_legenda text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); c public.wa_conversas%rowtype; ct public.wa_contas%rowtype;
        msg uuid; cam text := coalesce(p_midia->>'caminho',''); tipo text; nome text; leg text := nullif(trim(coalesce(p_legenda,'')),'');
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not public.pode('atendimento','criar') then raise exception 'Seu grupo de acesso não permite enviar mensagens.'; end if;
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  select * into ct from public.wa_contas where id = c.conta_id;
  if not ct.ativa then raise exception 'Este número de WhatsApp está desativado.'; end if;
  if c.optout_em is not null then raise exception 'O cliente pediu para não receber mensagens (opt-out). Envio bloqueado.'; end if;
  if c.bloqueado_em is not null then raise exception 'Contato bloqueado. Desbloqueie para enviar.'; end if;
  if not public.wa_janela_aberta(c) then
    raise exception 'Passaram 24h desde a última mensagem do cliente. Para mandar arquivo, retome a conversa com um modelo aprovado.';
  end if;
  if cam not like c.empresa_id::text || '/saida/%' and cam not like c.empresa_id::text || '/biblioteca/%'
     and cam not like c.empresa_id::text || '/figurinhas/%'
     -- encaminhar: arquivo de outra conversa que a pessoa também enxerga
     and not exists (select 1 from public.wa_mensagens m join public.wa_conversas c2 on c2.id = m.conversa_id
                      where m.empresa_id = c.empresa_id and m.midia->>'caminho' = cam and public.wa_ve_conversa(c2)) then
    raise exception 'Arquivo inválido.';
  end if;
  tipo := public.wa_tipo_midia(p_midia->>'mime');
  nome := left(coalesce(nullif(trim(p_midia->>'nome'),''), regexp_replace(cam, '^.*/', '')), 120);
  if tipo = 'audio' then leg := null; end if;

  insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, midia, status, enviado_por)
  values (c.empresa_id, c.id, 'saida', tipo, leg,
          jsonb_build_object('caminho', cam, 'mime', p_midia->>'mime', 'nome', nome), 'enviando', u->>'login')
  returning id into msg;
  update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(coalesce(leg, case when tipo = 'sticker' then '😀 Figurinha' else '📎 ' || nome end), 200),
         atendente = coalesce(atendente, u->>'login'), status = case when status = 'encerrada' then 'aberta' else status end
   where id = c.id;

  return jsonb_build_object('mensagem_id', msg, 'conversa_id', c.id, 'phone_number_id', ct.phone_number_id, 'para', c.wa_id,
                            'tipo', tipo, 'caminho', cam, 'nome', nome, 'legenda', leg);
end $$;
