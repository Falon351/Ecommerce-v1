-- Apply the business's requested number once; later owner edits remain intact.
INSERT INTO settings(key,value,updated_at)
VALUES('whatsapp','"5493624662654"'::jsonb,NOW())
ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW();
