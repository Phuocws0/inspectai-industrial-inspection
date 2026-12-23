CREATE TABLE work_orders (
    id TEXT PRIMARY KEY,
    inspection_id TEXT NOT NULL UNIQUE REFERENCES inspections(id),
    asset_id TEXT NOT NULL REFERENCES assets(id),
    plant_id TEXT NOT NULL REFERENCES sites(id),
    assignee_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK (status IN ('assigned','in_progress','awaiting_reinspection','reinspection','closed')),
    data JSONB NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX work_orders_scope ON work_orders(plant_id,status);
CREATE INDEX work_orders_assignee ON work_orders(assignee_id);
CREATE TABLE feedback_reviews (
    inspection_id TEXT NOT NULL REFERENCES inspections(id),
    evidence_id TEXT NOT NULL,
    reviewer_id TEXT NOT NULL REFERENCES users(id),
    plant_id TEXT NOT NULL REFERENCES sites(id),
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (inspection_id,evidence_id)
);
CREATE INDEX feedback_reviews_scope ON feedback_reviews(plant_id);
