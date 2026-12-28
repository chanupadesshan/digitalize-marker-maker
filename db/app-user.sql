-- The database user the app signs in as. Run by the db-setup service of docker-compose.yml at every start, as the
-- database's own superuser; running it again changes nothing. The app owns its tables, so that it can create and
-- extend them, but it cannot make users or databases, read files or run programs on the database server.
\getenv app_password APP_DB_PASSWORD

SELECT 'CREATE ROLE markerplan_app' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'markerplan_app') \gexec
ALTER ROLE markerplan_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
GRANT CONNECT ON DATABASE markerplan TO markerplan_app;
GRANT USAGE, CREATE ON SCHEMA public TO markerplan_app;

-- Tables made before the app had its own user belong to the superuser: hand them over (their id counters go with them).
SELECT format('ALTER TABLE public.%I OWNER TO markerplan_app', tablename)
  FROM pg_tables WHERE schemaname = 'public' AND tableowner <> 'markerplan_app' \gexec
