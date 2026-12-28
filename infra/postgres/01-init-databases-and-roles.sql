-- ============================================================================
-- 01: Create 4 isolated databases and 4 dedicated least-privilege service roles
-- Strict Database-per-Service enforcement at PostgreSQL privilege level
-- ============================================================================

CREATE ROLE user_svc LOGIN PASSWORD 'user_svc_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE venue_svc LOGIN PASSWORD 'venue_svc_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE booking_svc LOGIN PASSWORD 'booking_svc_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE payment_svc LOGIN PASSWORD 'payment_svc_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

CREATE DATABASE user_db;
CREATE DATABASE venue_db;
CREATE DATABASE booking_db;
CREATE DATABASE payment_db;

-- Revoke default PUBLIC connect so each service can ONLY reach its own database
REVOKE ALL ON DATABASE user_db FROM PUBLIC;
REVOKE ALL ON DATABASE venue_db FROM PUBLIC;
REVOKE ALL ON DATABASE booking_db FROM PUBLIC;
REVOKE ALL ON DATABASE payment_db FROM PUBLIC;

GRANT CONNECT ON DATABASE user_db TO user_svc;
GRANT CONNECT ON DATABASE venue_db TO venue_svc;
GRANT CONNECT ON DATABASE booking_db TO booking_svc;
GRANT CONNECT ON DATABASE payment_db TO payment_svc;

-- Reclaim idle transactions and idle sessions cleanly
ALTER DATABASE user_db SET idle_in_transaction_session_timeout = '30s';
ALTER DATABASE user_db SET idle_session_timeout = '10min';

ALTER DATABASE venue_db SET idle_in_transaction_session_timeout = '30s';
ALTER DATABASE venue_db SET idle_session_timeout = '10min';

ALTER DATABASE booking_db SET idle_in_transaction_session_timeout = '30s';
ALTER DATABASE booking_db SET idle_session_timeout = '10min';

ALTER DATABASE payment_db SET idle_in_transaction_session_timeout = '30s';
ALTER DATABASE payment_db SET idle_session_timeout = '10min';

