-- PostgreSQL init script
-- Runs once on first container start. Do NOT put schema here —
-- use numbered migration files in apps/api/src/db/migrations/ instead.

-- Create test database alongside main
CREATE DATABASE agenciaops_test
    WITH
    OWNER = postgres
    ENCODING = 'UTF8'
    LC_COLLATE = 'en_US.utf8'
    LC_CTYPE = 'en_US.utf8'
    TEMPLATE = template0;

-- Useful extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_stat_statements";
