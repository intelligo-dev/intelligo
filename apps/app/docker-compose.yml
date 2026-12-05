# The database for local development: Postgres with the pgvector
# extension, which the framework's migrations need.
#
#   docker compose up -d
#
# `intelligo create` pointed DATABASE_URL in .env.local at it. It listens
# on this machine only, on a port of its own so it does not collide with
# a Postgres you already run. Not for production: name your hosted
# database in the deployment's environment instead.
services:
  db:
    image: pgvector/pgvector:pg17
    ports:
      - "127.0.0.1:54329:5432"
    environment:
      POSTGRES_USER: intelligo
      POSTGRES_PASSWORD: intelligo
      POSTGRES_DB: intelligo
      # The framework keeps time in UTC, and checks that the database does.
      TZ: UTC
      PGTZ: UTC
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U intelligo -d intelligo"]
      interval: 2s
      timeout: 3s
      retries: 30

volumes:
  db-data:
