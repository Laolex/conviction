-- Runtime role for the API request process (DM 1, 1a). The password is set by scripts/db-setup.sh, never in SQL files.
-- Only the conviction_app row of the grant matrix is implemented here; the worker, AI and operator roles arrive with
-- the features that need them. No role gets DELETE or TRUNCATE.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conviction_app') THEN
    CREATE ROLE conviction_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO conviction_app;
ALTER ROLE conviction_app SET statement_timeout = '5s';
ALTER ROLE conviction_app SET search_path = public;

GRANT SELECT, INSERT ON users, wallets, auth_nonces, sessions, notice_acknowledgements, markets, market_cache,
  rooms, memberships, room_invites, room_events, market_snapshots, theses, thesis_revisions, assumptions,
  evidence, thesis_evidence, challenges, challenge_responses, scenarios, scenario_revisions, simulations,
  verifications TO conviction_app;
GRANT INSERT ON security_events TO conviction_app;
GRANT USAGE ON SEQUENCE security_events_id_seq TO conviction_app;
GRANT SELECT ON market_authorities TO conviction_app;

GRANT UPDATE (display_name) ON users TO conviction_app;
GRANT UPDATE (consumed_at, failed_attempts) ON auth_nonces TO conviction_app;
GRANT UPDATE (last_seen_at, revoked_at) ON sessions TO conviction_app;
GRANT UPDATE (slot, retrieved_at, rpc_label, raw_account, decoded, resolved, winning_side, stale, last_error, last_error_at) ON market_cache TO conviction_app;
GRANT UPDATE (title, status, last_seq, last_event_hash) ON rooms TO conviction_app;
GRANT UPDATE (status, status_changed_at) ON memberships TO conviction_app;
GRANT UPDATE (uses, revoked_at) ON room_invites TO conviction_app;
GRANT UPDATE (retracted_at, current_rev) ON theses TO conviction_app;
GRANT UPDATE (withdrawn_in_rev) ON assumptions TO conviction_app;
GRANT UPDATE (retracted_at) ON evidence TO conviction_app;
GRANT UPDATE (withdrawn_at, closed_at) ON challenges TO conviction_app;
