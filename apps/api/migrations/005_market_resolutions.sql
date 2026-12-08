-- G5 step 4: outcome scorecard. The first time Conviction observes a market as resolved, the poller records it here, once.
-- The scorecard scores only thesis revisions made before observed_at, so a participant cannot revise after the answer is known.
-- The market's creator sets the outcome; Conviction does not verify it. Insert-only: a changed on-chain value later is reported
-- by comparing with market_cache, never by editing this row.
CREATE TABLE market_resolutions (
  market_pda     text PRIMARY KEY REFERENCES markets(pda),
  winning_side   smallint NOT NULL CHECK (winning_side IN (1,2)), -- 1 = YES, 2 = NO (program encoding)
  observed_slot  bigint NOT NULL,
  observed_at    timestamptz NOT NULL DEFAULT now(),
  rpc_label      text NOT NULL,
  commitment     text NOT NULL CHECK (commitment = 'confirmed')
);
CREATE TRIGGER market_resolutions_immutable BEFORE UPDATE OR DELETE ON market_resolutions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
GRANT SELECT, INSERT ON market_resolutions TO conviction_app;
