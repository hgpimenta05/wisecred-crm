-- Mensagens rápidas em sequência (10/12/2026, pedido do Hugo, igual ao Megazap)
--  * tipo 'unica' (como sempre foi: texto + arquivo opcional) ou 'sequencia'
--  * itens: lista em ordem de [{"texto": "...", "arquivo_id": "uuid"}]; cada item vira uma mensagem
--    (arquivo com texto = arquivo com legenda; áudio vai sem legenda)
--  * texto continua obrigatório: na sequência guarda um resumo para a busca do "/"
alter table public.wa_respostas add column if not exists tipo  text  not null default 'unica';
alter table public.wa_respostas add column if not exists itens jsonb not null default '[]'::jsonb;
alter table public.wa_respostas drop constraint if exists wa_respostas_tipo_ck;
alter table public.wa_respostas add constraint wa_respostas_tipo_ck check (tipo in ('unica','sequencia'));
alter table public.wa_respostas drop constraint if exists wa_respostas_itens_ck;
alter table public.wa_respostas add constraint wa_respostas_itens_ck check (jsonb_typeof(itens) = 'array' and jsonb_array_length(itens) <= 30);
notify pgrst, 'reload schema';
