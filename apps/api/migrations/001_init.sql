-- Conviction V1 schema (implements docs/g2/G2-data-model.md revision 3.1 for the research path).
-- Not yet implemented here (recorded in docs/g3/G3-readiness.md): execution tables (intents, preparations,
-- transactions, relay_outbox, signature_attachments), the AI draft table, and the verifier/ai/operator roles.

CREATE TABLE schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table % is immutable (% rejected)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

-- ---------------------------------------------------------------- identity
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name  text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 40),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wallets (
  address       text PRIMARY KEY CHECK (char_length(address) BETWEEN 32 AND 44),
  user_id       uuid NOT NULL UNIQUE REFERENCES users(id),
  first_verified_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_nonces (
  nonce         text PRIMARY KEY,
  address       text NOT NULL,
  domain        text NOT NULL,
  message_text  text NOT NULL CHECK (char_length(message_text) <= 1024),
  issued_at     timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  failed_attempts smallint NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  consumed_at   timestamptz,
  CHECK (expires_at > issued_at)
);

CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  user_id       uuid NOT NULL REFERENCES users(id),
  wallet_address text NOT NULL REFERENCES wallets(address),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  replaced_session_id uuid
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE notice_acknowledgements (
  user_id       uuid NOT NULL REFERENCES users(id),
  notice_kind   text NOT NULL CHECK (notice_kind IN ('retention_and_visibility','devnet_and_resolution')),
  notice_version text NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, notice_kind, notice_version)
);
CREATE TRIGGER notice_ack_immutable BEFORE UPDATE OR DELETE ON notice_acknowledgements FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE security_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  user_id uuid,
  wallet_address text,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE TRIGGER security_events_immutable BEFORE UPDATE OR DELETE ON security_events FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- markets
CREATE TABLE market_authorities (
  authority     text PRIMARY KEY CHECK (char_length(authority) BETWEEN 32 AND 44),
  label         text NOT NULL,
  status        text NOT NULL CHECK (status IN ('curated','blocked')),
  note          text,
  added_by      text NOT NULL,
  added_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE markets (
  pda            text PRIMARY KEY CHECK (char_length(pda) BETWEEN 32 AND 44),
  program_id     text NOT NULL CHECK (program_id = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y'),
  network        text NOT NULL CHECK (network = 'solana-devnet'),
  market_id      numeric(20,0) NOT NULL,
  authority      text NOT NULL,
  collateral_mint text NOT NULL CHECK (collateral_mint = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ'),
  yes_mint       text NOT NULL,
  no_mint        text NOT NULL,
  vault          text NOT NULL,
  name           text NOT NULL,
  name_truncated boolean NOT NULL,
  start_ts       timestamptz NOT NULL,
  end_ts         timestamptz NOT NULL,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (program_id, market_id)
);
CREATE INDEX markets_authority_idx ON markets (authority);

CREATE TABLE market_cache (
  market_pda     text PRIMARY KEY REFERENCES markets(pda),
  slot           bigint NOT NULL,
  retrieved_at   timestamptz NOT NULL,
  rpc_label      text NOT NULL,
  raw_account    bytea NOT NULL CHECK (octet_length(raw_account) = 443),
  decoded        jsonb NOT NULL,
  resolved       boolean NOT NULL,
  winning_side   smallint NOT NULL CHECK (winning_side IN (0,1,2)),
  stale          boolean NOT NULL DEFAULT false,
  last_error     text,
  last_error_at  timestamptz
);

-- ---------------------------------------------------------------- rooms
CREATE TABLE rooms (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market_pda     text NOT NULL REFERENCES markets(pda),
  title          text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  created_by     uuid NOT NULL REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  last_seq       bigint NOT NULL DEFAULT 0,
  last_event_hash bytea
);
CREATE INDEX rooms_market_idx ON rooms (market_pda);
CREATE FUNCTION rooms_market_write_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.market_pda <> OLD.market_pda OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'rooms.market_pda, created_by and created_at are write-once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.last_seq < OLD.last_seq THEN RAISE EXCEPTION 'rooms.last_seq is monotonic'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rooms_write_once BEFORE UPDATE ON rooms FOR EACH ROW EXECUTE FUNCTION rooms_market_write_once();

CREATE TABLE memberships (
  room_id        uuid NOT NULL REFERENCES rooms(id),
  user_id        uuid NOT NULL REFERENCES users(id),
  wallet_address text NOT NULL REFERENCES wallets(address),
  role           text NOT NULL CHECK (role IN ('owner','participant')),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','left','removed')),
  joined_at      timestamptz NOT NULL DEFAULT now(),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
CREATE UNIQUE INDEX one_owner_per_room ON memberships (room_id) WHERE role = 'owner' AND status = 'active';

CREATE TABLE room_invites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        uuid NOT NULL REFERENCES rooms(id),
  token_hash     bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_by     uuid NOT NULL REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  max_uses       integer NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 20),
  uses           integer NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
  revoked_at     timestamptz
);

CREATE TABLE room_events (
  room_id        uuid NOT NULL REFERENCES rooms(id),
  seq            bigint NOT NULL CHECK (seq > 0),
  id             uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  type           text NOT NULL,
  actor_user_id  uuid REFERENCES users(id),
  actor_wallet   text,
  subject_kind   text,
  subject_id     text,
  payload        jsonb NOT NULL,
  client_request_id uuid,
  response       jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  prev_hash      bytea,
  event_hash     bytea NOT NULL CHECK (octet_length(event_hash) = 32),
  PRIMARY KEY (room_id, seq)
);
CREATE UNIQUE INDEX room_events_idem_idx ON room_events (room_id, actor_user_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE TRIGGER room_events_immutable BEFORE UPDATE OR DELETE ON room_events FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- snapshots (immutable)
CREATE TABLE market_snapshots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        uuid NOT NULL REFERENCES rooms(id),
  market_pda     text NOT NULL REFERENCES markets(pda),
  program_id     text NOT NULL,
  network        text NOT NULL,
  genesis_hash   text NOT NULL,
  slot           bigint NOT NULL,
  retrieved_at   timestamptz NOT NULL,
  rpc_label      text NOT NULL,
  commitment     text NOT NULL CHECK (commitment IN ('confirmed','finalized')),
  corroboration  text NOT NULL CHECK (corroboration IN ('two_provider','single_source')),
  secondary_observation jsonb NOT NULL,
  raw_account    bytea NOT NULL CHECK (octet_length(raw_account) = 443),
  decoded        jsonb NOT NULL,
  hash_version   smallint NOT NULL DEFAULT 1,
  hash           bytea NOT NULL CHECK (octet_length(hash) = 32),
  label          text CHECK (label IS NULL OR char_length(label) <= 80),
  captured_by    uuid NOT NULL REFERENCES users(id),
  captured_wallet text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, market_pda, slot, hash)
);
CREATE INDEX snapshots_room_idx ON market_snapshots (room_id, created_at DESC);
CREATE TRIGGER snapshots_immutable BEFORE UPDATE OR DELETE ON market_snapshots FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE FUNCTION snapshot_same_market() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM rooms r WHERE r.id = NEW.room_id AND r.market_pda = NEW.market_pda) THEN
    RAISE EXCEPTION 'snapshot market must equal the room market';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER snapshots_same_market BEFORE INSERT ON market_snapshots FOR EACH ROW EXECUTE FUNCTION snapshot_same_market();

-- ---------------------------------------------------------------- research
CREATE TABLE theses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        uuid NOT NULL REFERENCES rooms(id),
  author_user_id uuid NOT NULL REFERENCES users(id),
  author_wallet  text NOT NULL,
  side           text NOT NULL CHECK (side IN ('YES','NO')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  retracted_at   timestamptz,
  current_rev    integer NOT NULL DEFAULT 1
);
CREATE INDEX theses_room_idx ON theses (room_id, created_at);
CREATE FUNCTION theses_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.side <> OLD.side OR NEW.author_user_id <> OLD.author_user_id OR NEW.room_id <> OLD.room_id THEN
    RAISE EXCEPTION 'thesis side, author and room are immutable';
  END IF;
  IF OLD.retracted_at IS NOT NULL AND NEW.retracted_at IS DISTINCT FROM OLD.retracted_at THEN RAISE EXCEPTION 'retraction is set once'; END IF;
  IF NEW.current_rev < OLD.current_rev THEN RAISE EXCEPTION 'current_rev is monotonic'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER theses_guard BEFORE UPDATE ON theses FOR EACH ROW EXECUTE FUNCTION theses_guard();

CREATE TABLE thesis_revisions (
  thesis_id      uuid NOT NULL REFERENCES theses(id),
  rev_no         integer NOT NULL CHECK (rev_no >= 1),
  title          text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  body           text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  confidence_bps smallint NOT NULL CHECK (confidence_bps BETWEEN 100 AND 9900),
  snapshot_id    uuid REFERENCES market_snapshots(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  content_hash   bytea NOT NULL CHECK (octet_length(content_hash) = 32),
  PRIMARY KEY (thesis_id, rev_no)
);
CREATE TRIGGER thesis_revisions_immutable BEFORE UPDATE OR DELETE ON thesis_revisions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE assumptions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thesis_id      uuid NOT NULL REFERENCES theses(id),
  introduced_rev integer NOT NULL,
  text           text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 1000),
  withdrawn_in_rev integer,
  FOREIGN KEY (thesis_id, introduced_rev) REFERENCES thesis_revisions(thesis_id, rev_no)
);
CREATE FUNCTION assumptions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.text <> OLD.text OR NEW.thesis_id <> OLD.thesis_id OR NEW.introduced_rev <> OLD.introduced_rev THEN RAISE EXCEPTION 'assumption content is immutable'; END IF;
  IF OLD.withdrawn_in_rev IS NOT NULL THEN RAISE EXCEPTION 'withdrawal is set once'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assumptions_guard BEFORE UPDATE ON assumptions FOR EACH ROW EXECUTE FUNCTION assumptions_guard();

CREATE TABLE evidence (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        uuid NOT NULL REFERENCES rooms(id),
  author_user_id uuid NOT NULL REFERENCES users(id),
  author_wallet  text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('observed','sourced','claim')),
  title          text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  summary        text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 4000),
  snapshot_id    uuid REFERENCES market_snapshots(id),
  observed_field text,
  source_url     text,
  author_stated_retrieved_at timestamptz,
  quoted_content text,
  source_content_sha256 bytea,
  content_hash_origin text,
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  retracted_at   timestamptz,
  CHECK (
    (kind = 'observed' AND snapshot_id IS NOT NULL AND observed_field IS NOT NULL
        AND source_url IS NULL AND quoted_content IS NULL AND source_content_sha256 IS NULL)
 OR (kind = 'sourced'  AND source_url IS NOT NULL AND author_stated_retrieved_at IS NOT NULL
        AND quoted_content IS NOT NULL AND char_length(quoted_content) BETWEEN 1 AND 20000
        AND source_content_sha256 IS NOT NULL AND octet_length(source_content_sha256) = 32
        AND content_hash_origin IN ('author_submitted','fetcher_observed')
        AND snapshot_id IS NULL)
 OR (kind = 'claim'    AND snapshot_id IS NULL AND source_url IS NULL AND quoted_content IS NULL
        AND source_content_sha256 IS NULL)
  )
);
CREATE INDEX evidence_room_idx ON evidence (room_id, created_at);
CREATE FUNCTION evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'retracted_at') <> (to_jsonb(OLD) - 'retracted_at') THEN RAISE EXCEPTION 'evidence content is immutable'; END IF;
  IF OLD.retracted_at IS NOT NULL THEN RAISE EXCEPTION 'retraction is set once'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER evidence_guard BEFORE UPDATE ON evidence FOR EACH ROW EXECUTE FUNCTION evidence_guard();

CREATE TABLE thesis_evidence (
  thesis_id      uuid NOT NULL REFERENCES theses(id),
  evidence_id    uuid NOT NULL REFERENCES evidence(id),
  stance         text NOT NULL CHECK (stance IN ('supports','contradicts')),
  linked_by      uuid NOT NULL REFERENCES users(id),
  linked_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thesis_id, evidence_id, linked_by)
);

CREATE TABLE challenges (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id        uuid NOT NULL REFERENCES rooms(id),
  author_user_id uuid NOT NULL REFERENCES users(id),
  author_wallet  text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('challenge_assumption','contradictory_evidence','request_clarification','dispute_evidence')),
  target_kind    text NOT NULL CHECK (target_kind IN ('assumption','evidence','thesis')),
  target_id      uuid NOT NULL,
  body           text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  evidence_id    uuid REFERENCES evidence(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  withdrawn_at   timestamptz,
  closed_at      timestamptz,
  CHECK ( (kind='challenge_assumption'   AND target_kind='assumption')
       OR (kind='dispute_evidence'       AND target_kind='evidence')
       OR (kind='contradictory_evidence' AND target_kind IN ('thesis','assumption','evidence') AND evidence_id IS NOT NULL)
       OR (kind='request_clarification'  AND target_kind IN ('thesis','assumption','evidence')) )
);
CREATE INDEX challenges_target_idx ON challenges (target_kind, target_id);
CREATE FUNCTION challenges_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'withdrawn_at' - 'closed_at') <> (to_jsonb(OLD) - 'withdrawn_at' - 'closed_at') THEN RAISE EXCEPTION 'challenge content is immutable'; END IF;
  IF (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at)
     OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at) THEN RAISE EXCEPTION 'set once'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER challenges_guard BEFORE UPDATE ON challenges FOR EACH ROW EXECUTE FUNCTION challenges_guard();

CREATE TABLE challenge_responses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id   uuid NOT NULL REFERENCES challenges(id),
  author_user_id uuid NOT NULL REFERENCES users(id),
  author_wallet  text NOT NULL,
  body           text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER challenge_responses_immutable BEFORE UPDATE OR DELETE ON challenge_responses FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- scenarios
CREATE TABLE scenarios (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id         uuid NOT NULL REFERENCES rooms(id),
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  author_user_id  uuid NOT NULL REFERENCES users(id),
  author_wallet   text NOT NULL,
  parent_snapshot_id uuid REFERENCES market_snapshots(id),
  parent_revision_id uuid,
  root_snapshot_id   uuid NOT NULL REFERENCES market_snapshots(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ( (parent_snapshot_id IS NOT NULL)::int + (parent_revision_id IS NOT NULL)::int = 1 )
);
CREATE INDEX scenarios_room_idx ON scenarios (room_id, created_at);
CREATE TRIGGER scenarios_immutable BEFORE UPDATE OR DELETE ON scenarios FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE scenario_revisions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id     uuid NOT NULL REFERENCES scenarios(id),
  rev_no          integer NOT NULL CHECK (rev_no >= 1),
  assumptions     jsonb NOT NULL,
  config          jsonb NOT NULL,
  engine_version  text NOT NULL,
  input           jsonb NOT NULL,
  input_hash      bytea NOT NULL CHECK (octet_length(input_hash) = 32),
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario_id, rev_no)
);
CREATE TRIGGER scenario_revisions_immutable BEFORE UPDATE OR DELETE ON scenario_revisions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
ALTER TABLE scenarios ADD CONSTRAINT scenarios_parent_revision_fk FOREIGN KEY (parent_revision_id) REFERENCES scenario_revisions(id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE simulations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_id     uuid NOT NULL REFERENCES scenario_revisions(id),
  engine_version  text NOT NULL,
  output          jsonb NOT NULL,
  output_hash     bytea NOT NULL CHECK (octet_length(output_hash) = 32),
  computed_at     timestamptz NOT NULL DEFAULT now(),
  duration_ms     integer NOT NULL,
  UNIQUE (revision_id, engine_version)
);
CREATE TRIGGER simulations_immutable BEFORE UPDATE OR DELETE ON simulations FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- verifications (TERM 3, 4; DM 7)
CREATE TABLE verifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind    text NOT NULL CHECK (subject_kind IN
                    ('transaction_observation','intent_transaction','market_identity',
                     'snapshot_integrity','scenario_lineage','simulation_recompute')),
  subject_id      text NOT NULL,
  verifier_version text NOT NULL,
  fact_basis      text NOT NULL CHECK (fact_basis IN ('chain','conviction_recorded')),
  corroboration   text CHECK (corroboration IN ('two_provider','single_source','disagree','none')),
  result          text NOT NULL CHECK (result IN
                    ('pending','verified','single_source','mismatch','failed','unverifiable','unavailable',
                     'observed','observed_single_source','not_found',
                     'identity_match','identity_mismatch','identity_unverifiable',
                     'consistent','inconsistent','engine_unavailable')),
  checks          jsonb NOT NULL,
  providers       jsonb NOT NULL DEFAULT '[]',
  verified_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ( (fact_basis = 'chain' AND corroboration IS NOT NULL
             AND subject_kind IN ('transaction_observation','intent_transaction','market_identity'))
       OR (fact_basis = 'conviction_recorded' AND corroboration IS NULL
             AND subject_kind IN ('snapshot_integrity','scenario_lineage','simulation_recompute')) ),
  CHECK ( (subject_kind = 'transaction_observation' AND result IN ('observed','observed_single_source','not_found','unverifiable','unavailable'))
       OR (subject_kind = 'intent_transaction'      AND result IN ('pending','verified','single_source','mismatch','failed','unverifiable','unavailable'))
       OR (subject_kind = 'market_identity'         AND result IN ('identity_match','identity_mismatch','identity_unverifiable','unavailable'))
       OR (subject_kind = 'snapshot_integrity'      AND result IN ('consistent','inconsistent'))
       OR (subject_kind IN ('scenario_lineage','simulation_recompute')
                                                    AND result IN ('consistent','inconsistent','engine_unavailable')) ),
  CHECK ( (result IN ('verified','observed')                       AND corroboration = 'two_provider')
       OR (result IN ('single_source','observed_single_source')    AND corroboration = 'single_source')
       OR (result IN ('unverifiable','identity_unverifiable')      AND corroboration = 'disagree')
       OR (result IN ('unavailable','pending')                     AND corroboration = 'none')
       OR (result IN ('identity_match','identity_mismatch')        AND corroboration IN ('two_provider','single_source'))
       OR (result IN ('mismatch','failed','not_found')             AND corroboration IN ('two_provider','single_source'))
       OR (fact_basis = 'conviction_recorded') )
);
CREATE INDEX verifications_subject_idx ON verifications (subject_kind, subject_id, verified_at DESC);
CREATE TRIGGER verifications_immutable BEFORE UPDATE OR DELETE ON verifications FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
