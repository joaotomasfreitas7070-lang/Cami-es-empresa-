# Transportes Freitas — Gestão de Frota

Site simples para gerir a empresa de transportes. Substitui as folhas Excel de controlo mensal.

## Separadores
- **📊 Painel** – resultado do mês igual ao Excel: receita − gasóleo − portagens − comida − custos fixos − reserva de manutenção
  − salários (página Salários) = lucro; faturas por cobrar,
  resumo por semana (segunda a domingo) e por carrinha.
- **🚚 Viagens** – uma linha por viagem (cliente, origem → destino, km carregado/vazio, receita, portagens, comida, outros,
  nº fatura, estado). Mostra logo o preço por km, o preço mínimo, o lucro e a avaliação (OK / Abaixo do objetivo / PREJUÍZO).
  Toque em "Por cobrar" para marcar como pago. ✏️ para editar.
- **⛽ Abastecer** – km do conta-quilómetros, litros e valor → média L/100km real. O gasóleo das viagens é estimado com esta média.
- **💸 Despesas** – manutenção, pneus e avarias (saem da reserva) e outros gastos.
- **⚙️ Mais** – cópias de segurança, exportar para Excel, carrinhas, custos fixos e parâmetros (preço objetivo, reserva…).

## 📱 Organização no telemóvel (atualização 12)
Código em `organizar.js` (só mexe na apresentação, não nos dados).
- Todos os documentos (orçamento, relatório do mês, recibos, mapas e comprovativos) saem em PDF com o logótipo, por `pdf.js`. `window.print()` não funciona no site instalado no iPhone.
- Barra de baixo: Painel, Viagens, Clientes, Gastos e Mais. *Clientes* e *Gastos* juntam páginas que já existiam (`viagens`, `abastecer`, `despesas`).
- Painel: *Hoje* (lucro, atalhos, 3 avisos, quem deve), *Contas do mês* e *Evolução*.
- Formulários fechados: abrem com o botão "Novo…" ou ao editar. Um formulário novo deve entrar na lista `FORMS`.
- *Mais* é um menu; cada linha abre uma `.pag`. A Equipa entra por aí, para quem vê as finanças.
- Ao publicar, subir `VERSAO` em `app.js` e o número de `CACHE` em `sw.js` (têm de ser iguais).

## 🚐 Carrinhas (atualização 11)
O site voltou a trabalhar com carrinhas (sem alvará). A versão do camião com grua está guardada no ramo `claude/camiao-grua`.
Não é preciso correr nada no Supabase para o site funcionar.
- **Viagens**: preço por km ou valor acordado, mercadoria, peso em **kg** e forma de descarga. Avisa se a carga passa o que a carrinha leva.
- **Carrinhas**: peso bruto e quanto pode levar. Com 2 500 kg ou mais de peso bruto, avisa que é preciso alvará.
- **Preços**: *Mais → Parâmetros*. O botão **Usar valores das carrinhas** aplica 0,70 €/km, 8 L/100 km, reserva 0,08 €/km e gasóleo a 1,91 €/L.
  Na primeira sincronização de quem gere as finanças, estes valores entram sozinhos (`passarParaCarrinhas()`), uma só vez.
- **Capa**: `img/capa.png` (entrada, carregamento e PIN).
- **Custo real por km** (Mais): (custos fixos + média mensal dos salários, com subsídios) ÷ km com carga por mês, mais gasóleo e reserva.
- **Registos antigos**: o peso em toneladas (`peso`) é lido por `pesoDe()` e passa a kg (`pesoKg`) ao editar; viagens e orçamentos à hora continuam a abrir.

## 📝 Orçamentos, contactos, entregas e assinatura (atualização 9)
Não precisa de correr nada no Supabase. Código em `comercial.js`.
- **Orçamentos** (Viagens → Orçamentos, ou 📝 no Painel): recolha, entrega, km ou valor, portagens. **Gerar orçamento** numera, faz o PDF no telemóvel (`pdf.js`) e abre a partilha. Mostra só a quem vê preços quanto sobra.
- **Contactos**: estado de cada empresa, histórico e data para voltar a ligar (aviso no Painel). Dá para colar uma lista.
- **Entregas**: dia, hora, morada, acessos. Avisa de horas sobrepostas e de peso a mais. Passa a viagem com um toque.
- **✍️ Assinatura** na viagem, com comprovativo em PDF. Avisa se as horas mudarem depois de assinadas.
- **Pessoas**: validade do CAM.
- Orçamentos, entregas e histórico ficam dentro do registo do cliente (`clientes`); a assinatura fica na viagem. Não criar tipos novos em
  `TIPOS_SYNC` sem primeiro mudar `registos_tipo_check` no Supabase: um registo recusado é retirado do dispositivo.

## ✅ Verificação diária e preços protegidos (atualização 10)
Em *Mais*, o Patrão vê o cartão **Falta atualizar no Supabase**, com o código pronto a copiar. Desaparece quando estiver feito.
- **Verificação** (Viagens → Verificação): 9 pontos antes de sair. Um problema cria logo um aviso em Equipa; se for grave, diz para não sair.
- **`supabase/equipa-8.sql`**: tipos `comercial` e `verificacoes`. Sem ela, tudo funciona, mas as verificações ficam só no telemóvel de quem as fez.
- **Preços**: com a atualização 8, orçamentos, preços dos clientes, tabela de preços e ordenado vão no registo `comercial`, que só chega a quem
  tem a permissão *precos*. Ver `Privado` em `equipa.js`: separa antes de enviar e volta a juntar ao receber.
- **`notificar`** (versão 3): entregas de hoje e amanhã, contactos para ligar e lembrete da verificação.

## Onde ficam os dados
Sempre no navegador do dispositivo (funciona sem internet). Com a conta ligada em **⚙️ Mais → Guardar na internet**,
são também guardados no Supabase e sincronizados entre dispositivos.

### Ligar ao Supabase (uma vez)
1. Criar projeto em supabase.com.
2. SQL Editor → colar `supabase/criar-tabela.sql` → Run.
3. Authentication → URL Configuration → Site URL = endereço do site no GitHub Pages.
4. Project Settings → API → copiar o *Project URL* e a chave pública (*anon* / *publishable*) para `config.js`.
   Nunca usar a chave *service_role* / *secret*.

## Equipa (empresa, pessoas e permissões)
1. Correr `supabase/equipa.sql` e depois `supabase/equipa-2.sql` no Supabase (SQL Editor → Run), uma vez cada.
2. O patrão entra no site → **Equipa** → *Criar empresa*. Os dados que já existiam passam para a empresa.
3. Em **Equipa → Pessoas**, adicionar cada pessoa com o email e o papel (Patrão, RH, Contabilidade,
   Logística/Tráfego, Condutor, Mecânico, Marketing) e enviar o convite (📤).
4. A pessoa cria conta no site com esse email e entra logo na empresa.

Todos podem pedir férias/folgas e reportar problemas nas carrinhas. O que cada papel vê e faz é
escolhido pelo patrão em **Equipa → O que cada papel pode fazer**; as regras são aplicadas também
na base de dados (Row Level Security), não só no ecrã.

### Avisos automáticos no Painel
- 🎂 Aniversários: 1 dia antes e no próprio dia (RH e Marketing; permissão "avisos_aniversarios"). Também os anos de casa.
- 🏖️ Férias aprovadas que começam nos próximos 7 dias (RH e Logística; permissão "avisos_ferias").
- 👤 Cada pessoa é lembrada de completar telemóvel e data de nascimento; o RH vê quem tem dados em falta.

## Salários, clientes, escalas e relatórios (atualização 3)
Correr `supabase/equipa-3.sql` no Supabase (uma vez).
- **Entrar primeiro:** com a internet ligada, o site abre no ecrã de entrada.
- **💶 Salários** (RH, Contabilidade, Patrão): fichas (ordenado, IRS %, sub. alimentação, NIF/NISS/IBAN),
  processamento mensal com faltas, horas extra (+25 % / +37,5 % / +50 %), adiantamentos, 14 ordenados
  (subsídios de férias e Natal nos meses escolhidos), SS, IRS, FCT, seguro AT, custo empresa, mapa (PDF/Excel).
  Sem km nem ajudas de custo. Cada pessoa vê só os seus recibos depois de o mês ser fechado.
- **🏢 Clientes** (Viagens → Clientes): ficha, histórico, faturado, por cobrar, preço habitual €/km.
- **📅 Escalas** (Equipa → Escalas): turnos por pessoa/carrinha, repetição, avisos de conflitos e férias.
- **📄 Relatórios em PDF:** relatório do mês, mapa de salários e recibos (imprimir / guardar como PDF).

## 🔔 Notificações no telemóvel (Web Push)
1. Correr `supabase/notificacoes.sql` no Supabase (ativa pg_net e pg_cron, cria as tabelas e o resumo das 07:30).
2. Supabase → **Edge Functions → Deploy a new function → Via editor**, nome **`notificar`**, colar
   `supabase/functions/notificar/index.ts` → Deploy. Depois, nas definições da função, **desligar "Verify JWT"**
   (a função tem a sua própria proteção: segredo guardado na base de dados).
3. No site: **⚙️ Mais → 🔔 Ativar neste telemóvel** (no iPhone, abrir pelo ícone do ecrã principal; iOS 16.4+).

As chaves VAPID e o segredo são criados sozinhos na primeira utilização e ficam em `push_config` (sem acesso pelo site).
Avisos na hora: pedidos de férias (quem aprova), respostas às férias, avarias (mecânico/logística; urgentes ficam no ecrã),
problema resolvido, recibo fechado, turnos novos. Resumo diário: aniversários, férias da equipa, turno do dia,
seguro/inspeção/IUC a terminar, pedidos por aprovar e problemas abertos.

## 🔒 Desbloqueio e folha de salários completa
- Ao abrir a app (e ao voltar depois de X minutos em segundo plano, por defeito 5) é pedido o **Face ID / impressão
  digital**, o **PIN** (4–6 números, guardado só como impressão cifrada no telemóvel) ou a **palavra-passe**.
  5 PIN errados → sai da conta. Configurar em **Mais → Segurança**. O PIN e o Face ID funcionam sem internet.
- **Folha de salários** (Equipa → Salários): todas as colunas do mapa (tempo, abonos, descontos, sub. alimentação,
  a receber, SS empresa, FCT, seguro AT, custo), edição direta nos rascunhos, fechar/pagar todos, e **resumo do ano**
  mês a mês por pessoa (a receber / bruto / custo) com subsídios de férias e Natal.

## 👤 Contas criadas pelo RH e PIN obrigatório
- Ao adicionar uma pessoa, o RH/Patrão pode pôr uma **palavra-passe inicial**: a conta é criada logo pela Edge Function
  (só para pessoas já na equipa e só por quem tem "pessoas_gerir"), e pode enviar os dados por WhatsApp.
- **1.ª entrada:** a pessoa escolhe a sua palavra-passe (a do RH deixa de funcionar) e cria o **PIN obrigatório**;
  pode ativar o Face ID. Depois disso a app abre sempre com PIN/Face ID.
- **Esqueci-me do PIN:** envia o email de recuperação, apaga o PIN do telemóvel e sai; ao voltar a entrar cria um PIN novo.
- Telemóvel com sessão mas sem PIN → pede primeiro a palavra-passe e só depois deixa criar o PIN.
- Requer a versão nova de `supabase/functions/notificar/index.ts` publicada no Supabase.
- **Mandar alguém embora:** Equipa → Pessoas → 🗑️ → escolher "só tirar da equipa" ou "apagar também a conta".
  Apagar a conta (pela Edge Function) remove o email/palavra-passe no Supabase e as notificações; o trabalho feito fica guardado.

## 🧭 Painel por papel e documentos do condutor (atualização 4)
Correr `supabase/equipa-4.sql` no Supabase (uma vez) e voltar a publicar a função (Edge Functions → notificar → Code → colar `supabase/functions/notificar/index.ts` → Deploy, com "Verify JWT" desligado).
- **Painel** mostra o que interessa a cada papel: condutor (turno de hoje, a sua carrinha, últimas viagens), logística (escala do dia, estado da frota), RH (aniversários, ausências, salários do mês, documentos a tratar), patrão/contabilidade (tudo + finanças).
- **Documentos do condutor**: validade da carta (e categorias), cartão de tacógrafo e exame médico. Preenche-se em Equipa → Pessoas ("Documentos de condução") ou pelo próprio em Equipa → "🪪 Os meus documentos".
- Avisos no site e notificação diária aos 60, 30 e 7 dias, no dia e depois de expirar; a escala avisa se o condutor tem a carta expirada.

## 📄 Guias de transporte e documentos das viagens (atualização 5)
Correr `supabase/equipa-5.sql` no Supabase (uma vez) e voltar a publicar a função `notificar`.
- **Guias** (Equipa → 📄 Guias): o condutor ou a logística pedem a guia e dizem a carga, o dia e o local. O RH anexa o PDF (e o nº). O condutor e a logística são avisados. Enquanto não estiver pronta, o condutor vê "⛔ não saia do local de carga sem a guia".
- Permissões novas: `guias_pedir` (condutor, logística), `guias_fazer` (RH) e `guias_ver_todas` (logística).
- **Viagens → 📎 Outros documentos**: CMR, contrato de transporte, comprovativo de entrega… Pode juntar vários ficheiros a cada viagem; quem vê a viagem vê os documentos.

## 📢 Nº interno e mensagens à equipa (atualização 6)
1. No Supabase → **SQL Editor** → cole `supabase/equipa-6.sql` → **Run** (uma vez). As pessoas que já existem ficam numeradas pela ordem de entrada (o patrão é o Nº 001).
2. No Supabase → **Edge Functions** → `smart-handler` (notificar) → cole o novo `supabase/functions/notificar/index.ts` → **Deploy** (para as mensagens chegarem como notificação).
- Cada pessoa nova recebe o nº seguinte sozinha. O RH pode mudar o nº ao editar a pessoa (não deixa repetir).
- **Equipa → 📢 Mensagens**: o RH escolhe Todos, Condutores, outro grupo, ou procura pelo nome ou pelo nº (ex: `3, 5, 10-12` + Enter) e envia na app (notificação), por email/Gmail (cópia oculta), por SMS ou WhatsApp um a um.

## ⏱️ Ponto — controlo das horas (atualização 7)
1. No Supabase → **SQL Editor** → cole `supabase/equipa-7.sql` → **Run** (uma vez).
2. No Supabase → **Edge Functions** → `smart-handler` (notificar) → cole o novo `supabase/functions/notificar/index.ts` → **Deploy** (avisos de correções).
- Cada pessoa marca no **Painel**: ▶️ Entrar, ☕ Pausa, ↩️ Voltar, ⏹️ Sair. A hora é a do **servidor** (mudar o relógio do telemóvel não serve de nada) e fica guardado o **local**.
- Ninguém consegue escrever ou mudar marcações à mão: esquecimentos vão por **✏️ Pedir correção** (com motivo, até 31 dias para trás) e o RH aprova ou recusa — fica tudo registado.
- **Equipa → ⏱️ Ponto** (RH / patrão): quem está a trabalhar agora, correções por aprovar, **horas a verificar** (sem saída, sem localização, longe da base, viagens/abastecimentos sem ponto, km que não batem com as horas, dias longos, semanas de mais de 48 h), horas de cada um e mapa de horas em PDF para assinar.
- Ao **preparar o mês** nos salários, as horas extra do ponto entram sozinhas (1.ª hora, seguintes, descanso/feriado).

## 🏠 Casas das Obras (site à parte)
Fotos semanais das casas das obras, com regras e avisos aos encarregados: ver [`obras/README.md`](obras/README.md).
- **Regras do Estado** (`regras.js`): salário mínimo, Segurança Social, FCT, limite do subsídio de refeição e IVA, com data e fonte. A app usa os valores de cada mês,
  passa quem está no salário mínimo antigo para o novo e avisa ao abrir. Uma verificação semanal atualiza o ficheiro; as instruções estão no topo dele.

## 📷 Fotos dos meus documentos (atualização 9)
`supabase/equipa-9.sql` cria o cofre privado `documentos` (já aplicado a 27/12/2026).
- **Mais → Eu → 🪪 Os meus documentos**: Cartão de Cidadão, carta, Cartão Europeu de Seguro de Doença, IBAN, ficha de aptidão e outros. Tudo opcional.
- Só a própria pessoa vê, envia e apaga as suas fotos (nem o patrão nem o RH). As regras estão na base de dados.
- Se alguém sair da empresa, deve apagar as suas fotos antes; quem gere o Supabase também as pode apagar em Storage → documentos.

## 🛡️ Segurança (atualização 10)
- `supabase/equipa-10.sql` (aplicado a 27/12/2026): uma só empresa, sem acesso sem sessão, dados pessoais dos colegas filtrados, ficheiros só para quem vê o registo.
- As bibliotecas estão em `lib/` (supabase-js 2.118.0 e jszip 3.10.1): a app não corre código de outros sites.
- Cada página tem uma lista do que pode carregar (Content-Security-Policy, no topo do HTML). Um serviço novo tem de ser lá acrescentado.
- Em `clientes/index.html` os scripts estão autorizados pela sua impressão digital: **quem mudar um script tem de atualizar o `sha256-…`**, senão o formulário deixa de funcionar.

## 🗓️ Cópias automáticas (atualização 11)
- `supabase/equipa-11.sql` (aplicado a 27/12/2026): todas as sextas às 22:00 UTC a base de dados guarda uma cópia de tudo em `copias` (as últimas 26). Só o patrão as vê, em **Mais → Cópias e Excel**, e pode descarregá-las e repô-las com "Carregar cópia". As fotos e os PDF não vão na cópia.
- **Orçamentos**: aviso quando os km em vazio ficam por preencher; opção para empresas da UE (IVA – autoliquidação).
