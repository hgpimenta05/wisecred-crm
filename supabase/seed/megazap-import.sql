-- Importação do Megazap (04/12/2026): 20 etiquetas e 22 mensagens rápidas da Wisecred.
-- Rodar uma vez, depois de 20261204000003. Não duplica se rodar de novo.
do $$
declare emp uuid;
begin
  select id into emp from public.empresas where nome ilike '%wisecred%' order by criado_em limit 1;
  if emp is null then raise exception 'Empresa Wisecred não encontrada'; end if;
  insert into public.wa_etiquetas (empresa_id, nome, cor, ordem, criado_por) values
    (emp, 'AGUARDANDO AUMENTO', '#a3b10e', 0, 'importado do Megazap'),
    (emp, 'CAPTADO DISCADORA', '#7c3aed', 1, 'importado do Megazap'),
    (emp, 'CLIENTE CARTEIRA', '#0d9488', 2, 'importado do Megazap'),
    (emp, 'CLT', '#78716c', 3, 'importado do Megazap'),
    (emp, 'CONSÓRCIO', '#94a3b8', 4, 'importado do Megazap'),
    (emp, 'CONTATO ERRADO', '#e53935', 5, 'importado do Megazap'),
    (emp, 'DISPARO ZAP', '#2196f3', 6, 'importado do Megazap'),
    (emp, 'EXÉRCITO', '#b5a400', 7, 'importado do Megazap'),
    (emp, 'FGTS', '#16a34a', 8, 'importado do Megazap'),
    (emp, 'GOV. MG', '#dc2626', 9, 'importado do Megazap'),
    (emp, 'GOV. RJ', '#0ea5e9', 10, 'importado do Megazap'),
    (emp, 'INSS', '#1a21f2', 11, 'importado do Megazap'),
    (emp, 'RECEPTIVO', '#15803d', 12, 'importado do Megazap'),
    (emp, 'RECEPTIVO TRÁFEGO PAGO', '#166534', 13, 'importado do Megazap'),
    (emp, 'SEM INTERESSE', '#6b7280', 14, 'importado do Megazap'),
    (emp, 'SEM MARGEM', '#ef4444', 15, 'importado do Megazap'),
    (emp, 'SIAPE APOSENTADO', '#111827', 16, 'importado do Megazap'),
    (emp, 'SIAPE ATIVO', '#111827', 17, 'importado do Megazap'),
    (emp, 'SIAPE CELETISTA', '#111827', 18, 'importado do Megazap'),
    (emp, 'SIAPE PENSIONISTA', '#111827', 19, 'importado do Megazap')
  on conflict (empresa_id, lower(nome)) do nothing;
  insert into public.wa_respostas (empresa_id, atalho, texto, dono, criado_por)
  select emp, a, t, null, 'importado do Megazap' from (values
    ('/avaliação', 'Caso tenha gostado do nosso atendimento nos ajude dando uma avaliação no google: https://g.page/r/CSeUVVU6-ajEEAg/review'),
    ('/poderia', 'Gostaria de fazer uma consulta para verificar se temos alguma opção de empréstimo disponível para você no momento. Poderia me passar seu CPF, por gentileza? Assim consigo analisar e verificar as melhores possibilidades! 😊'),
    ('/isabela', 'Olá Muito prazer! Meu nome é Isabela e vou realizar seu atendimento a partir de agora 🤗 OBSERVAÇÃO: para imprevistos ou dúvidas fora do horário de atendimento por gentileza me chamar em meu número particular 35998561673 citado acima no cartão de apresentação 📞'),
    ('/vitoria', 'Olá! Prazer meu nome é Vitória, irei realizar seu atendimento a partir de agora. 🤗'),
    ('/atendimento', 'Meu nome é Ana Luiza e irei dar continuidade ao seu atendimento.'),
    ('/clt', 'No momento, o Empréstimo e Refinanciamento CLT não está disponível. Assim que houver disponibilidade, poderemos verificar novamente as condições para você.'),
    ('/bom dia', 'Olá, bom diaaa! Que você tenha um dia abençoado🙏 Tudo bem com você?'),
    ('/livia', 'Olá! Meu nome é Livia, irei realizar seu atendimento a partir de agora.😊'),
    ('/pegar contracheque', 'Segue abaixo um vídeo explicativo de como pegar o contracheque no seu portal do SOU.GOV:'),
    ('/pegar extrato', 'Segue abaixo um vídeo explicativo de como pegar o extrato de consignações ativas no seu portal do SOU.GOV:'),
    ('/desbloqueio inss', 'segue video com instrução para o desbloqueio do benefício:'),
    ('/sem margem', 'verifiquei suas margens e contratos ativos e por enquanto não encontramos nenhuma opção de crédito consignado disponível. Vamos mantendo contato e assim que tiver alguma alteração na sua margem, pode mandar seu extrato atualizado aqui pra gente que simulamos pra você!'),
    ('/sem', 'No momento, estamos sem opções de empréstimo disponíveis para o seu perfil. Mas quero deixar claro que, assim que surgir uma nova oportunidade ou condição disponível, teremos prazer em entrar em contato para verificar as possibilidades para você. Agradeço muito pela confiança e fico à disposição! 😊'),
    ('/tarde', 'Olá, boa tarde! Meu nome é Vedrana vou dar continuidade no seu atendimento! 😊'),
    ('/bom dia vedrana', 'Olá, bom dia! Tudo bem ? Meu nome é Vedrana, vou dar continuidade ao seu atendimento! 😊'),
    ('/extrato', 'Ola, poderia me enviar seu extrato de consignação e o contracheque para uma análise completa?'),
    ('/saidahonrosa', 'Olá, tudo bem aí? há alguns dias você aceitou que mandássemos uma simulação aqui pra você e desde então não obtivemos seu retorno. Gostaria de entender se ainda não encontrou uma oferta de crédito que atenda suas expectativas ou se já chegou a contratar depois que conversamos? Tem algo que possamos fazer por você ou prefere que por hora encerremos nosso contato?'),
    ('/informação', 'Olá,você pode me confirmar se você é do SIAPE ou algum outro órgão?'),
    ('/docs', 'Para solicitarmos o valor, agora preciso apenas do seu documento de identificação, pode ser o RG frente e verso ou a carteira de motorista e o seu endereço completo, consegue me enviar agora?'),
    ('/extrato.contracheque', 'pra gente confirmar os valores preciso apenas do seu extrato de consignações ativas e o seu último contra cheque, consegue me enviar agora?'),
    ('/numero', 'Segue abaixo meu contato pessoa caso precise de atendimento fora do horário de expediente: (35)99157-0656 ou pelo link https://wa.me/message/5V3PDUSITHAXJ1'),
    ('/links', 'Vou te apresentar um pouco da minha empresa, basta acessar os links abaixo e você terá acesso a todas as nossas informações e avaliações de alguns clientes. 🥰😄 📎 Página no Google https://share.google/Xd07SGsIq95BZrUHm 📎 Instagram https://www.instagram.com/wisecred_oficial?igsh=a215bHpndTdlbmJo')
  ) v(a, t) where not exists (select 1 from public.wa_respostas r where r.empresa_id = emp and lower(r.atalho) = lower(v.a));
end $$;
