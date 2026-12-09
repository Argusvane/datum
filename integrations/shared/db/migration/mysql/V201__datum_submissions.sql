-- Datum submissions no longer keep submit attempts: the browser sends no submission key, every delivery is judged and
-- stored as a new record, and nothing answers a retry with an earlier receipt. The table V200 made held only the receipt
-- each key was first accepted with (its primary key was the form, the version and the key), so it goes as a whole.
DROP TABLE IF EXISTS datum_submission_digest;
