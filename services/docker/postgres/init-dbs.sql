-- Create companion databases used by integration tests and optional token-svc sidecar.
SELECT 'CREATE DATABASE max_scope_svc_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'max_scope_svc_test')\gexec

SELECT 'CREATE DATABASE max_scope_tokens'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'max_scope_tokens')\gexec
