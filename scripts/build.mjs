// Monta public/index.html a partir de src/crm.html e gera public/config.js com as variáveis do Vercel.
// Uso: SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/build.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const url = process.env.SUPABASE_URL || '';
const anonKey = process.env.SUPABASE_ANON_KEY || '';
mkdirSync('public', { recursive: true });

const corpo = readFileSync('src/crm.html', 'utf8');
const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0C2026">
<link rel="icon" type="image/png" href="marca/simbolo.png">
<link rel="apple-touch-icon" href="marca/simbolo.png">
<script src="config.js"></script>
<script src="vendor/supabase.js"></script>
</head>
<body>
${corpo}
<script src="whatsapp/conversas.js" onload="window.render&&window.render()"></script>
<script src="nfse/nfse.js" onload="window.render&&window.render()"></script>
</body>
</html>
`;
writeFileSync('public/index.html', html);

// A chave anon é pública por desenho (a segurança está nas regras RLS do banco).
// Nunca coloque aqui a service_role.
const cfg = url && anonKey ? { url, anonKey } : null;
writeFileSync('public/config.js', cfg ? `window.CRM_CFG=${JSON.stringify(cfg)};\n` : '/* SUPABASE_URL/SUPABASE_ANON_KEY não definidos: roda em modo demonstração */\n');
console.log(cfg ? 'Build com Supabase: ' + url : 'Build em modo demonstração (sem Supabase)');
