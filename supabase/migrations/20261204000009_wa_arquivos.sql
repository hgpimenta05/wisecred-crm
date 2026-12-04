-- =====================================================================
-- Wisecred CRM — Conversas: enviar arquivos e banco de arquivos (04/12/2026)
-- Rodar DEPOIS de 20261204000008. Pode rodar mais de uma vez.
--  * A tela sobe o arquivo no Storage (bucket whatsapp, pasta da empresa):
--      <empresa>/saida/...       arquivo enviado numa conversa
--      <empresa>/biblioteca/...  banco de arquivos (vídeos de instrução etc.)
--  * wa_preparar_midia: confere as regras e registra a mensagem; a Edge
--    Function whatsapp-enviar manda para a Meta com um link temporário.
--  * wa_arquivos: banco de arquivos da empresa. Mensagem rápida pode ter
--    um arquivo junto (wa_respostas.arquivo_id).
-- =====================================================================

create table if not exists public.wa_arquivos (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  nome        text not null check (length(trim(nome)) between 1 and 120),
  caminho     text not null unique,
  mime        text not null,
  tamanho     bigint,
  criado_por  text default (public.meu_usuario()->>'login'),
  criado_em   timestamptz not null default now(),
  check (caminho like empresa_id::text || '/biblioteca/%')
);
alter table public.wa_arquivos enable row level security;
drop policy if exists ver on public.wa_arquivos;
create policy ver on public.wa_arquivos for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','ver'));
drop policy if exists gerir on public.wa_arquivos;
create policy gerir on public.wa_arquivos for all to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'))
  with check (empresa_id = public.minha_empresa() and public.pode('atendimento','editar'));
grant select, insert, update, delete on public.wa_arquivos to authenticated;

alter table public.wa_respostas add column if not exists arquivo_id uuid references public.wa_arquivos(id) on delete set null;

-- Storage: subir arquivo para enviar (quem envia) e para o banco (quem edita)
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    execute 'drop policy if exists wa_subir_midia on storage.objects';
    execute $p$create policy wa_subir_midia on storage.objects for insert to authenticated
             with check (bucket_id = 'whatsapp' and (storage.foldername(name))[1] = public.minha_empresa()::text
                         and (((storage.foldername(name))[2] = 'saida' and public.pode('atendimento','criar'))
                           or ((storage.foldername(name))[2] = 'biblioteca' and public.pode('atendimento','editar'))))$p$;
    execute 'drop policy if exists wa_apagar_biblioteca on storage.objects';
    execute $p$create policy wa_apagar_biblioteca on storage.objects for delete to authenticated
             using (bucket_id = 'whatsapp' and (storage.foldername(name))[1] = public.minha_empresa()::text
                    and (storage.foldername(name))[2] = 'biblioteca' and public.pode('atendimento','editar'))$p$;
  end if;
end $$;

-- Tipo que a Meta aceita para cada arquivo (o resto vai como documento)
create or replace function public.wa_tipo_midia(p_mime text) returns text
language sql immutable as $$
  select case
    when lower(p_mime) in ('image/jpeg','image/png') then 'image'
    when lower(p_mime) in ('video/mp4','video/3gpp') then 'video'
    when lower(p_mime) in ('audio/aac','audio/mp4','audio/mpeg','audio/amr','audio/ogg','audio/x-m4a','audio/mp3') then 'audio'
    else 'document' end
$$;

create or replace function public.wa_preparar_midia(p_conversa uuid, p_midia jsonb, p_legenda text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
  if not public.wa_janela_aberta(c) then
    raise exception 'Passaram 24h desde a última mensagem do cliente. Para mandar arquivo, retome a conversa com um modelo aprovado.';
  end if;
  if cam not like c.empresa_id::text || '/saida/%' and cam not like c.empresa_id::text || '/biblioteca/%' then
    raise exception 'Arquivo inválido.';
  end if;
  tipo := public.wa_tipo_midia(p_midia->>'mime');
  nome := left(coalesce(nullif(trim(p_midia->>'nome'),''), regexp_replace(cam, '^.*/', '')), 120);
  if tipo = 'audio' then leg := null; end if;   -- áudio não leva legenda na Meta

  insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, midia, status, enviado_por)
  values (c.empresa_id, c.id, 'saida', tipo, leg,
          jsonb_build_object('caminho', cam, 'mime', p_midia->>'mime', 'nome', nome), 'enviando', u->>'login')
  returning id into msg;
  update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(coalesce(leg, '📎 ' || nome), 200),
         atendente = coalesce(atendente, u->>'login'), status = case when status = 'encerrada' then 'aberta' else status end
   where id = c.id;

  return jsonb_build_object('mensagem_id', msg, 'conversa_id', c.id, 'phone_number_id', ct.phone_number_id, 'para', c.wa_id,
                            'tipo', tipo, 'caminho', cam, 'nome', nome, 'legenda', leg);
end $$;

revoke all on function public.wa_preparar_midia(uuid,jsonb,text) from public, anon;
grant execute on function public.wa_preparar_midia(uuid,jsonb,text) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_arquivos; exception when others then null; end;
end $$;
