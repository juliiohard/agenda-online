# Agenda Online

Sistema de agendamento para pequenos negócios (salão, nail designer, barbearia, consultório).

- **Cliente:** abre o link do negócio (`/b/seu-negocio`), escolhe serviço, dia e horário livre e informa nome e WhatsApp. Não precisa criar conta. Recebe um link pessoal para ver ou cancelar.
- **Dono:** cria conta com e-mail e senha e acompanha tudo no painel (`/painel`): agenda da semana e do dia, receita prevista, ocupação, lançamento manual de horários, cancelamentos, serviços (duração, preço, ativo) e horário de funcionamento com pausa.

O servidor confere cada pedido de agendamento dentro de uma transação, então dois clientes não ficam com o mesmo horário.

### Sinal via Pix
- Porcentagem configurável (contas novas começam com **15%**), calculada sobre o preço do serviço.
- Depois de agendar, a cliente vê o valor, o **Pix copia e cola** já com o valor (gerado pelo próprio sistema, padrão do Banco Central, sem intermediário) e um botão para mandar o comprovante no WhatsApp.
- O horário fica **reservado** pelo prazo escolhido (padrão 2 horas). Sem pagamento, ele é liberado sozinho.
- No painel, você toca em **Sinal recebido** e o agendamento fica confirmado. Dá para confirmar mesmo depois do prazo, se o horário continuar livre.
- O sinal só é cobrado depois que a chave Pix estiver cadastrada. Agendamentos lançados por você no painel não cobram sinal.

### Lembrete por WhatsApp na véspera
- Todo dia, a partir do horário escolhido (padrão **18:00**), a cliente com atendimento confirmado no dia seguinte recebe um lembrete com o link para cancelar.
- **Automático:** com a WhatsApp Cloud API configurada (veja abaixo), o servidor envia sozinho, uma vez por agendamento, e tenta de novo até 3 vezes se der erro.
- **Sem configurar nada:** o painel mostra os lembretes de amanhã com um botão **Enviar** que abre o WhatsApp com a mensagem pronta.

### Folgas, feriados e cancelamento
- Bloqueie um dia ou um período (folga, férias, curso). Os dias somem da página da cliente, e o painel avisa se já havia alguém marcado.
- Um botão adiciona os **feriados nacionais** dos próximos 12 meses (incluindo Sexta-feira Santa). Feriados estaduais e municipais você bloqueia à mão.
- **Antecedência mínima para cancelar** (padrão 24 horas): depois disso, a cliente só cancela falando com você. Quem ainda não pagou o sinal pode desistir até o horário.
- Campo livre de política (por exemplo: "em caso de falta, o sinal não é devolvido"), mostrado antes de agendar.

## Tecnologias

| Parte | Escolha |
|---|---|
| Servidor | Node.js 20+ com Express 5 |
| Banco de dados | SQLite (arquivo único, via better-sqlite3) |
| Login | E-mail e senha (hash scrypt), sessão em cookie `HttpOnly` |
| Validação | zod |
| Frontend | HTML, CSS e JavaScript puros, sem etapa de build |
| Testes | `node --test` |

## Rodar no seu computador

Pré-requisito: [Node.js](https://nodejs.org) 20 ou mais novo.

```bash
npm install
```

```bash
npm run dev
```

Abra http://localhost:3000, crie uma conta e configure serviços e horários no painel.

Testes automáticos:

```bash
npm test
```

## Colocar no ar

O app é um único processo Node que guarda tudo num arquivo SQLite. Em qualquer hospedagem, você precisa de:

1. um **disco persistente** montado onde fica o banco (`DATABASE_FILE`), senão os dados somem a cada deploy;
2. **HTTPS** (as hospedagens abaixo já dão);
3. as variáveis de `.env.example` (`NODE_ENV=production` e `TRUST_PROXY=1` bastam na maioria dos casos).

Opções que funcionam bem:

- **Railway** ou **Render**: conecte o repositório do GitHub, adicione um volume em `/app/data` e use o `Dockerfile` incluso.
- **Fly.io**: `fly launch` detecta o Dockerfile. Crie um volume e monte-o em `/app/data`.
- **VPS** (Hostinger, DigitalOcean, Contabo): `docker build -t agenda . && docker run -d -p 3000:3000 -v agenda-data:/app/data agenda`, com Nginx ou Caddy na frente para o HTTPS.

### Ligar o lembrete automático (WhatsApp Cloud API)

1. Crie um app em [developers.facebook.com](https://developers.facebook.com) com o produto **WhatsApp** e cadastre um número só para o negócio. Esse número não pode estar em uso no app comum do WhatsApp.
2. Em **Modelos de mensagem**, crie um modelo da categoria **Utilidade**, idioma Português (BR), chamado `lembrete_agendamento`, com este corpo:

   > Olá, {{1}}! Passando para lembrar do seu horário de {{2}} amanhã, {{3}}, às {{4}}, no {{5}}. Até amanhã!

3. Depois da aprovação, configure `WHATSAPP_TOKEN` (token permanente de um usuário do sistema), `WHATSAPP_PHONE_NUMBER_ID` e `PUBLIC_URL` na hospedagem.

A Meta cobra por mensagem de utilidade enviada (alguns centavos por lembrete). Confira o preço atual na página de preços do WhatsApp Business.

**Backup:** copie o arquivo do banco regularmente (por exemplo `sqlite3 agenda.db ".backup backup.db"`).

## Estrutura

```
src/
  server.js        inicia o servidor
  app.js           rotas, páginas e segurança
  db.js            banco e migrações
  auth.js          senhas e sessões
  security.js      cabeçalhos, proteção CSRF, limite de tentativas
  slots.js         cálculo de horários livres
  bookings.js      criação, cancelamento e sinal (atômicos)
  pix.js           Pix copia e cola (BR Code)
  reminders.js     lembretes por WhatsApp
  holidays.js      feriados nacionais
  schemas.js       validação das entradas
  routes/          auth.js (login), owner.js (painel), public.js (clientes)
public/
  index.html       início com cadastro e login
  painel.html      painel do dono
  agendar.html     página pública de agendamento
  reserva.html     cliente vê ou cancela o agendamento
test/api.test.js   testes da API
prototipo/         primeira versão (artefato), só para referência
```

## API

Rotas do painel exigem login (cookie de sessão). Pedidos que alteram dados precisam ser JSON e vir do mesmo site.

| Método | Rota | Uso |
|---|---|---|
| POST | `/api/auth/signup` | cria conta e negócio |
| POST | `/api/auth/login` · `/api/auth/logout` | entra e sai |
| GET | `/api/auth/me` | usuário e negócio logados |
| GET, PUT | `/api/business` | configurações do negócio |
| GET, POST, PUT, DELETE | `/api/services[/:id]` | serviços |
| GET | `/api/bookings?from=&to=` | agendamentos do período |
| POST | `/api/bookings` | lançamento manual |
| POST | `/api/bookings/:id/cancel` | cancelar |
| POST | `/api/bookings/:id/deposit` | marcar sinal como recebido |
| GET | `/api/reminders` | lembretes de amanhã, com texto pronto |
| POST | `/api/bookings/:id/reminded` | marcar lembrete enviado à mão |
| GET, POST, DELETE | `/api/blocks[/:id]` | folgas e feriados |
| POST | `/api/blocks/holidays` | bloquear feriados nacionais |
| GET | `/api/availability?serviceId=&date=` | horários livres (painel) |
| GET | `/api/public/b/:slug` | dados públicos do negócio |
| GET | `/api/public/b/:slug/availability?serviceId=` | horários livres para o cliente |
| POST | `/api/public/b/:slug/bookings` | cliente agenda |
| GET, POST | `/api/public/bookings/:token[/cancel]` | cliente vê ou cancela |

## Próximos passos sugeridos

- Confirmação automática do sinal com um provedor de Pix (Mercado Pago, Asaas, Efí), sem precisar tocar em "Sinal recebido"
- QR Code do Pix na tela (hoje é só o copia e cola)
- Remarcar horário em vez de cancelar e agendar de novo
- Recuperação de senha por e-mail
