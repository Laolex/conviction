-- G5 step 3: stated-likelihood updates (design: docs/g4/evidence-to-simulation-design.md, "Stated-likelihood updates").
-- A participant states, per piece of evidence, how many times more likely it is under YES than under NO. Conviction multiplies
-- those ratios into the odds implied by the thesis's stated confidence. Every input and the result are CLAIMs. The record is
-- insert-only. The posterior is plain arithmetic on stated numbers: it is not an estimate of the market's probability.
CREATE TABLE stated_updates (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id              uuid NOT NULL REFERENCES rooms(id),
  thesis_id            uuid NOT NULL,
  thesis_rev_no        integer NOT NULL,
  method               text NOT NULL CHECK (method = 'stated-lr-v1'),
  prior_yes_micro      integer NOT NULL CHECK (prior_yes_micro BETWEEN 0 AND 1000000),
  posterior_yes_micro  integer NOT NULL CHECK (posterior_yes_micro BETWEEN 0 AND 1000000),
  update_hash          bytea NOT NULL CHECK (octet_length(update_hash) = 32),
  author_user_id       uuid NOT NULL REFERENCES users(id),
  author_wallet        text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (thesis_id, thesis_rev_no) REFERENCES thesis_revisions(thesis_id, rev_no)
);
CREATE INDEX stated_updates_room_idx ON stated_updates (room_id, created_at);
CREATE TABLE stated_update_items (
  update_id    uuid NOT NULL REFERENCES stated_updates(id),
  item_no      integer NOT NULL CHECK (item_no >= 0),
  evidence_id  uuid NOT NULL REFERENCES evidence(id),
  lr_scaled    bigint NOT NULL CHECK (lr_scaled BETWEEN 100 AND 1000000), -- likelihood ratio x 10^4, so 0.01 to 100
  rationale    text NOT NULL CHECK (char_length(rationale) BETWEEN 1 AND 500),
  PRIMARY KEY (update_id, item_no),
  UNIQUE (update_id, evidence_id)
);
CREATE TRIGGER stated_updates_immutable BEFORE UPDATE OR DELETE ON stated_updates FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER stated_update_items_immutable BEFORE UPDATE OR DELETE ON stated_update_items FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
GRANT SELECT, INSERT ON stated_updates, stated_update_items TO conviction_app;
-- Challenges may target a stated update (target_id = its id): clarification or contradictory evidence only.
ALTER TABLE challenges DROP CONSTRAINT challenges_target_kind_check;
ALTER TABLE challenges DROP CONSTRAINT challenges_kind_target_check;
ALTER TABLE challenges ADD CONSTRAINT challenges_target_kind_check
  CHECK (target_kind IN ('assumption','evidence','thesis','scenario_grounding','stated_update'));
ALTER TABLE challenges ADD CONSTRAINT challenges_kind_target_check
  CHECK ( (kind='challenge_assumption'   AND target_kind='assumption')
       OR (kind='dispute_evidence'       AND target_kind='evidence')
       OR (kind='contradictory_evidence' AND target_kind IN ('thesis','assumption','evidence','scenario_grounding','stated_update') AND evidence_id IS NOT NULL)
       OR (kind='request_clarification'  AND target_kind IN ('thesis','assumption','evidence','scenario_grounding','stated_update')) );
