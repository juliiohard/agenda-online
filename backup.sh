#!/bin/sh
# Copia o banco de dados para ./backups (rode na VPS, na pasta do projeto).
mkdir -p backups
docker compose exec -T app node -e "const D=require('better-sqlite3');new D(process.env.DATABASE_FILE).backup('/app/data/backup.db').then(()=>console.log('ok'))" \
  && docker compose cp app:/app/data/backup.db "backups/agenda-$(date +%F).db" && echo "Backup salvo em backups/"
