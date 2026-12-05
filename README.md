# Agenda Online

Sistema de agendamento para pequenos negócios (salão, nail designer, barbearia, consultório).

- **Cliente:** abre o link do negócio (`/b/seu-negocio`), escolhe serviço, dia e horário livre e informa nome e WhatsApp. Não precisa criar conta. Recebe um link pessoal para ver ou cancelar.
- **Dono:** cria conta com e-mail e senha e acompanha tudo no painel (`/painel`): agenda da semana e do dia, receita prevista, ocupação, lançamento manual de horários, cancelamentos, serviços (duração, preço, ativo) e horário de funcionamento com pausa.

O servidor confere cada pedido de agendamento dentro de uma transação, então dois clientes não ficam com o mesmo horário.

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
  bookings.js      criação e cancelamento (atômicos)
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
| GET | `/api/availability?serviceId=&date=` | horários livres (painel) |
| GET | `/api/public/b/:slug` | dados públicos do negócio |
| GET | `/api/public/b/:slug/availability?serviceId=` | horários livres para o cliente |
| POST | `/api/public/b/:slug/bookings` | cliente agenda |
| GET, POST | `/api/public/bookings/:token[/cancel]` | cliente vê ou cancela |

## Próximos passos sugeridos

- Lembrete automático por WhatsApp ou e-mail na véspera
- Vários profissionais, cada um com a própria agenda
- Sinal ou pagamento antecipado via Pix
- Bloqueio de dias (folgas e feriados) e antecedência mínima para cancelar
- Recuperação de senha por e-mail
