CREATE TABLE sites (
 id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, data JSONB NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1, active BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO sites(id,code,data) VALUES
('plant-hcm','SGN-01','{"id":"plant-hcm","name":"Saigon Precision Plant","code":"SGN-01","location":"Ho Chi Minh City","activeLines":0,"status":"operational"}'),
('plant-bd','BDG-02','{"id":"plant-bd","name":"Binh Duong Heavy Foundry","code":"BDG-02","location":"Binh Duong","activeLines":0,"status":"operational"}'),
('plant-dn','DAD-03','{"id":"plant-dn","name":"Da Nang Micro-Electronics Hub","code":"DAD-03","location":"Da Nang","activeLines":0,"status":"operational"}');
ALTER TABLE users ADD COLUMN plant_ids TEXT[] NOT NULL DEFAULT ARRAY['plant-hcm','plant-bd','plant-dn'];
ALTER TABLE assets ALTER COLUMN data TYPE JSONB USING data::jsonb;
ALTER TABLE tasks ALTER COLUMN data TYPE JSONB USING data::jsonb;
ALTER TABLE inspections ALTER COLUMN data TYPE JSONB USING data::jsonb;
ALTER TABLE notifications ALTER COLUMN data TYPE JSONB USING data::jsonb;
ALTER TABLE audit ALTER COLUMN data TYPE JSONB USING data::jsonb;
ALTER TABLE assets ADD COLUMN plant_id TEXT REFERENCES sites(id);
UPDATE assets SET plant_id=data->>'plantId';
ALTER TABLE assets ALTER COLUMN plant_id SET NOT NULL;
ALTER TABLE tasks ADD COLUMN plant_id TEXT REFERENCES sites(id);
UPDATE tasks SET plant_id=a.plant_id FROM assets a WHERE a.id=tasks.asset_id;
ALTER TABLE tasks ALTER COLUMN plant_id SET NOT NULL;
ALTER TABLE inspections ADD COLUMN plant_id TEXT REFERENCES sites(id);
UPDATE inspections SET plant_id=a.plant_id FROM assets a WHERE a.id=inspections.data->>'assetId';
ALTER TABLE inspections ALTER COLUMN plant_id SET NOT NULL;
ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent'));
ALTER TABLE audit ADD COLUMN plant_id TEXT REFERENCES sites(id);
ALTER TABLE sessions ADD COLUMN id TEXT UNIQUE;
UPDATE sessions SET id='session-' || md5(token_hash);
ALTER TABLE sessions ALTER COLUMN id SET NOT NULL;
ALTER TABLE sessions ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT 'Unknown device';
CREATE TABLE login_attempts (key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, blocked_until DOUBLE PRECISION NOT NULL DEFAULT 0, updated_at DOUBLE PRECISION NOT NULL);
CREATE TABLE checklist_templates (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, plant_id TEXT REFERENCES sites(id), active BOOLEAN NOT NULL DEFAULT TRUE, latest_version INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE checklist_versions (template_id TEXT NOT NULL REFERENCES checklist_templates(id), version INTEGER NOT NULL, data JSONB NOT NULL, published_by TEXT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(template_id,version));
INSERT INTO checklist_templates(id,code) VALUES ('visual-review','VISUAL-QC');
INSERT INTO checklist_versions(template_id,version,data) VALUES ('visual-review',1,'{"id":"visual-review","name":"Visual inspection review","standard":"Internal QC","category":"visual","description":"Independent visual inspection checks","items":[{"id":"image-clear","code":"VIS-01","title":"Image is clear and shows the intended component","standard":"Internal QC","required":true},{"id":"findings-reviewed","code":"VIS-02","title":"AI findings independently reviewed","standard":"Internal QC","required":true}]}');
CREATE TABLE inspection_schedules (id TEXT PRIMARY KEY, plant_id TEXT NOT NULL REFERENCES sites(id), created_by TEXT NOT NULL REFERENCES users(id), active BOOLEAN NOT NULL DEFAULT TRUE, next_run_at TIMESTAMPTZ NOT NULL, interval_hours INTEGER NOT NULL CHECK(interval_hours BETWEEN 1 AND 8760), due_hours INTEGER NOT NULL CHECK(due_hours BETWEEN 1 AND 8760), data JSONB NOT NULL, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE schedule_runs (id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL REFERENCES inspection_schedules(id), slot TIMESTAMPTZ NOT NULL, task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id), UNIQUE(schedule_id,slot));
CREATE TABLE worker_status (id TEXT PRIMARY KEY, last_seen_at TIMESTAMPTZ NOT NULL, last_result JSONB NOT NULL);
CREATE INDEX assets_plant ON assets(plant_id);
CREATE INDEX tasks_scope ON tasks(plant_id,status,seq DESC);
CREATE INDEX inspections_scope ON inspections(plant_id,owner_id,seq DESC);
CREATE INDEX audit_scope ON audit(plant_id,seq DESC);
CREATE INDEX schedules_due ON inspection_schedules(next_run_at) WHERE active;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX tasks_due ON tasks ((data->>'dueAt')) WHERE status IN ('assigned','in_progress','changes_requested');
CREATE OR REPLACE FUNCTION protect_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'This history is append-only' USING ERRCODE='42501';
END;
$$;
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON audit FOR EACH ROW EXECUTE FUNCTION protect_append_only();
CREATE TRIGGER immutable_checklist_versions BEFORE UPDATE OR DELETE ON checklist_versions FOR EACH ROW EXECUTE FUNCTION protect_append_only();
