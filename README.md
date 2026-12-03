# Wisecred CRM

CRM de correspondente bancário (crédito consignado) da Wisecred Soluções Financeiras.
Página única em HTML + JavaScript, banco PostgreSQL no Supabase e hospedagem no Vercel.

No ar: https://wisecred-crm.vercel.app (cada push na `main` publica sozinho).

## Pastas

| Pasta | O que tem |
|---|---|
| `src/crm.html` | O sistema (telas, regras e adaptador do Supabase) |
| `scripts/build.mjs` | Monta `public/index.html` e `public/config.js` |
| `public/vendor/` | supabase-js 2.45.4 (licença MIT) |
| `public/whatsapp/` | Tela de Conversas (WhatsApp oficial da Meta) |
| `supabase/migrations/` | Banco: tabelas, regras de acesso (RLS), auditoria, arquivos e WhatsApp |
| `supabase/functions/` | Funções do WhatsApp (envio e webhook) |
| `supabase/seed/` | Cria a primeira empresa e o usuário master |

## Como funciona

- Sem `SUPABASE_URL` e `SUPABASE_ANON_KEY`, o build gera o modo demonstração (dados só no navegador).
- Com as duas variáveis, aparece a tela de login (e-mail e senha) e os dados vão para o Supabase.
- Cada empresa só enxerga os próprios dados (multiempresa). Permissões seguem os grupos de acesso de Administrativo › Usuários; vendedor só vê a própria produção.
- Exportações para Excel ficam registradas na auditoria (LGPD).

## Colocar no ar

1. **Supabase**: criar o projeto na região São Paulo (`sa-east-1`).
2. Rodar no SQL Editor, nesta ordem: `supabase/migrations/20261203000001_crm.sql`, `supabase/migrations/20261203000002_whatsapp.sql` e `supabase/seed/primeira-empresa.sql` (com os seus dados).
3. Em Authentication › URL Configuration, colocar o endereço do Vercel como Site URL.
4. **Vercel**: importar este repositório e definir as variáveis `SUPABASE_URL` e `SUPABASE_ANON_KEY` (Settings › API do Supabase). O resto já está em `vercel.json`.
5. Abrir o endereço, clicar em "Primeiro acesso" com o e-mail do master e definir a senha.

A chave `anon` é pública por desenho. **Nunca** coloque a `service_role` neste repositório nem no Vercel.

## WhatsApp

Funções em `supabase/functions/`. Segredos (no Supabase, não aqui): `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` e, opcional, `WHATSAPP_TOKEN`.
O `whatsapp-webhook` é publicado com `--no-verify-jwt`.

## Desenvolvimento

```bash
node scripts/build.mjs                       # modo demonstração
SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/build.mjs
npx serve public
```
