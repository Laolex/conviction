-- G5 stage 1: scenario grounding (design: docs/g4/evidence-to-simulation-design.md).
-- A grounding is a participant's CLAIM about why a scenario input was chosen: which thesis revision and assumption it stands
-- for and which evidence was cited. It never changes input_hash; it has its own grounding_hash. All rows are insert-only.
CREATE TABLE scenario_groundings (
  revision_id    uuid PRIMARY KEY REFERENCES scenario_revisions(id),
  thesis_id      uuid,
  thesis_rev_no  integer,
  grounding_hash bytea NOT NULL CHECK (octet_length(grounding_hash) = 32),
  created_by     uuid NOT NULL REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (thesis_id, thesis_rev_no) REFERENCES thesis_revisions(thesis_id, rev_no),
  CHECK ((thesis_id IS NULL) = (thesis_rev_no IS NULL))
);
CREATE TABLE scenario_grounding_items (
  revision_id             uuid NOT NULL REFERENCES scenario_groundings(revision_id),
  item_no                 integer NOT NULL CHECK (item_no >= 0),
  engine_assumption_index integer NOT NULL CHECK (engine_assumption_index >= 0),
  thesis_assumption_id    uuid REFERENCES assumptions(id),
  rationale               text NOT NULL CHECK (char_length(rationale) BETWEEN 1 AND 1000),
  PRIMARY KEY (revision_id, item_no),
  UNIQUE (revision_id, engine_assumption_index)
);
CREATE TABLE scenario_grounding_evidence (
  revision_id uuid NOT NULL,
  item_no     integer NOT NULL,
  evidence_id uuid NOT NULL REFERENCES evidence(id),
  PRIMARY KEY (revision_id, item_no, evidence_id),
  FOREIGN KEY (revision_id, item_no) REFERENCES scenario_grounding_items(revision_id, item_no)
);
CREATE TRIGGER scenario_groundings_immutable BEFORE UPDATE OR DELETE ON scenario_groundings FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER scenario_grounding_items_immutable BEFORE UPDATE OR DELETE ON scenario_grounding_items FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER scenario_grounding_evidence_immutable BEFORE UPDATE OR DELETE ON scenario_grounding_evidence FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
GRANT SELECT, INSERT ON scenario_groundings, scenario_grounding_items, scenario_grounding_evidence TO conviction_app;
-- Challenges may target a grounding (target_id = the grounding's revision_id). Only the two kinds that make sense for a claim
-- about reasoning apply: asking for clarification and offering contradictory evidence.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'challenges'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%target_kind%' LOOP
    EXECUTE format('ALTER TABLE challenges DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE challenges ADD CONSTRAINT challenges_target_kind_check
  CHECK (target_kind IN ('assumption','evidence','thesis','scenario_grounding'));
ALTER TABLE challenges ADD CONSTRAINT challenges_kind_target_check
  CHECK ( (kind='challenge_assumption'   AND target_kind='assumption')
       OR (kind='dispute_evidence'       AND target_kind='evidence')
       OR (kind='contradictory_evidence' AND target_kind IN ('thesis','assumption','evidence','scenario_grounding') AND evidence_id IS NOT NULL)
       OR (kind='request_clarification'  AND target_kind IN ('thesis','assumption','evidence','scenario_grounding')) );
