-- Legt den Datenbankbenutzer der Anhangsuche an. Kann beliebig oft laufen.
\set ON_ERROR_STOP on
SELECT 'CREATE ROLE mailsearch LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mailsearch') \gexec
ALTER ROLE mailsearch WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'pw';
ALTER ROLE mailsearch SET default_transaction_read_only = on;
ALTER ROLE mailsearch SET statement_timeout = '30s';
GRANT USAGE ON SCHEMA mail_archiver TO mailsearch;
-- Nur einzelne Spalten, keine Postfach-Passwoerter
GRANT SELECT ("Id", "Name", "EmailAddress") ON mail_archiver."MailAccounts" TO mailsearch;
GRANT SELECT ("Id", "MailAccountId", "Subject", "From", "To", "SentDate", "FolderName", "IsOutgoing") ON mail_archiver."ArchivedEmails" TO mailsearch;
-- Haekchen "auch in Cc und Mailtext"
GRANT SELECT ("Cc", "Bcc", "Body") ON mail_archiver."ArchivedEmails" TO mailsearch;
-- Mailansicht
GRANT SELECT ("HtmlBody", "BodyUntruncatedHtml", "BodyUntruncatedText") ON mail_archiver."ArchivedEmails" TO mailsearch;
GRANT SELECT ("ContentId") ON mail_archiver."EmailAttachments" TO mailsearch;
GRANT SELECT ("Id", "ArchivedEmailId", "FileName", "ContentType", "Size") ON mail_archiver."EmailAttachments" TO mailsearch;

-- PDF- und Bildansicht: Anhangsinhalte lesen
GRANT SELECT ("AttachmentContentId", "Content") ON mail_archiver."EmailAttachments" TO mailsearch;
GRANT SELECT ("Id", "Content") ON mail_archiver."AttachmentContents" TO mailsearch;

-- Loeschen geht nur ueber diese zwei Funktionen; direkte Schreibrechte hat mailsearch nicht.
CREATE SCHEMA IF NOT EXISTS anhangsuche;
GRANT USAGE ON SCHEMA anhangsuche TO mailsearch;

CREATE OR REPLACE FUNCTION anhangsuche.delete_mails(ids int[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE n int;
BEGIN
  INSERT INTO mail_archiver."AccessLogs" ("Username", "Type", "Timestamp", "EmailId", "EmailSubject", "EmailFrom", "MailAccountId")
  SELECT 'Anhangsuche', 7, now() AT TIME ZONE 'UTC', "Id", left("Subject", 255), left("From", 255), "MailAccountId"
  FROM mail_archiver."ArchivedEmails" WHERE "Id" = ANY(ids);
  -- Anhaenge und Original haengen per ON DELETE CASCADE daran; gesperrte Mails blockt der Trigger von mail-archiver
  DELETE FROM mail_archiver."ArchivedEmails" WHERE "Id" = ANY(ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $fn$;

CREATE OR REPLACE FUNCTION anhangsuche.delete_attachments(ids int[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE n int; mails int[];
BEGIN
  SELECT array_agg(DISTINCT "ArchivedEmailId") INTO mails FROM mail_archiver."EmailAttachments" WHERE "Id" = ANY(ids);
  PERFORM 1 FROM mail_archiver."ArchivedEmails" WHERE "Id" = ANY(mails) FOR UPDATE;
  IF EXISTS (SELECT 1 FROM mail_archiver."ArchivedEmails" WHERE "Id" = ANY(mails) AND "IsLocked") THEN
    RAISE EXCEPTION 'Email is locked';
  END IF;
  INSERT INTO mail_archiver."AccessLogs" ("Username", "Type", "Timestamp", "EmailId", "EmailSubject", "EmailFrom", "SearchParameters", "MailAccountId")
  SELECT 'Anhangsuche', 7, now() AT TIME ZONE 'UTC', e."Id", left(e."Subject", 255), left(e."From", 255), left('Anhang entfernt: ' || a."FileName", 255), e."MailAccountId"
  FROM mail_archiver."EmailAttachments" a JOIN mail_archiver."ArchivedEmails" e ON e."Id" = a."ArchivedEmailId" WHERE a."Id" = ANY(ids);
  DELETE FROM mail_archiver."EmailAttachments" WHERE "Id" = ANY(ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  -- Die Originalmail enthaelt den Anhang ebenfalls und muss deshalb mit weg
  DELETE FROM mail_archiver."RawMessages" WHERE "ArchivedEmailId" = ANY(mails);
  UPDATE mail_archiver."ArchivedEmails" e SET "HasAttachments" = false
  WHERE e."Id" = ANY(mails) AND e."HasAttachments" AND NOT EXISTS (SELECT 1 FROM mail_archiver."EmailAttachments" a WHERE a."ArchivedEmailId" = e."Id");
  RETURN n;
END $fn$;

REVOKE ALL ON FUNCTION anhangsuche.delete_mails(int[]), anhangsuche.delete_attachments(int[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anhangsuche.delete_mails(int[]), anhangsuche.delete_attachments(int[]) TO mailsearch;

-- Eigene Tabellen: Kategorien von Hand, Absenderregeln, Versand an Paperless. Kein Fremdschluessel, damit mail-archiver unberuehrt bleibt.
CREATE TABLE IF NOT EXISTS anhangsuche.attachment_category (attachment_id int PRIMARY KEY, category text NOT NULL);
CREATE TABLE IF NOT EXISTS anhangsuche.sender_category (sender text PRIMARY KEY, category text NOT NULL);
CREATE TABLE IF NOT EXISTS anhangsuche.paperless (attachment_id int PRIMARY KEY, task_id text NOT NULL, status text NOT NULL DEFAULT 'pending', document_id int, message text, sent_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS anhangsuche.auto_category (attachment_id int PRIMARY KEY, category text NOT NULL, rules text NOT NULL);
GRANT SELECT, INSERT, UPDATE, DELETE ON anhangsuche.auto_category, anhangsuche.attachment_category, anhangsuche.sender_category, anhangsuche.paperless TO mailsearch;
-- Eintraege zu inzwischen geloeschten Anhaengen aufraeumen
DELETE FROM anhangsuche.auto_category c WHERE NOT EXISTS (SELECT 1 FROM mail_archiver."EmailAttachments" a WHERE a."Id" = c.attachment_id);
DELETE FROM anhangsuche.attachment_category c WHERE NOT EXISTS (SELECT 1 FROM mail_archiver."EmailAttachments" a WHERE a."Id" = c.attachment_id);
DELETE FROM anhangsuche.paperless p WHERE NOT EXISTS (SELECT 1 FROM mail_archiver."EmailAttachments" a WHERE a."Id" = p.attachment_id);
