// Keep the detailed status for the latest job only. A tab can miss its
// completion and reconnect after other jobs have replaced that status.
export const jobJournalSchema = `
  CREATE TABLE IF NOT EXISTS room_jobs (
    room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    body TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS answer_outcomes (
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    job_id TEXT NOT NULL,
    saved INTEGER NOT NULL,
    PRIMARY KEY (room_id, job_id)
  ) WITHOUT ROWID;
`
