# Mail-Archiver on Steroids

Weboberfläche zum Suchen und Aufräumen in einem bestehenden [mail-archiver](https://github.com/s1t5/mail-archiver). Greift direkt auf dessen Postgres-Datenbank zu.

## Funktionen

- Suche in Betreff, Absender, Empfänger und Dateinamen, auf Wunsch auch in Cc und Mailtext
- Filter nach Ordner, Kategorie, Zeitraum, Größe und Dateityp
- Übersicht nach Absendern oder Maildomains ab einer Mindestzahl an Mails
- Hinweise auf Spam und Phishing nach festen Regeln
- Vorschau für Mails, PDFs und Bilder; externe Bilder nur auf Klick
- Auswahl per Kästchen oder Mausrahmen, Löschen von Mails oder nur ihren Anhängen
- Automatische Kategorien für Anhänge, von Hand oder je Absender änderbar
- Versand von PDFs an Paperless-ngx (optional)

## Einrichten

1. Dateien nach `attachment-search` neben die Compose-Datei von mail-archiver legen.
2. Dort `npm ci --omit=dev` ausführen.
3. Die Dienste aus `docker-compose.example.yml` in den Stack übernehmen und `SEARCH_DB_PASSWORD` und `SEARCH_PASSWORD` setzen.
4. Stack starten, die Oberfläche läuft auf Port 8661.

Nach Änderungen am Code reicht ein Neustart des Containers. Hat sich `init.sql` geändert, zuerst den Init-Container starten.

## Gut zu wissen

- **Gelöschtes ist endgültig weg.** Die Entf-Taste in der Mailansicht löscht ohne Rückfrage. Vorher ein Backup der Datenbank anlegen.
- Die Datenbankrolle `mailsearch` darf nur einzelne Spalten lesen und löscht über zwei eigene Funktionen. Gesperrte Mails bleiben erhalten.
- Eigene Daten liegen im Schema `anhangsuche`, die Tabellen von mail-archiver werden nicht umgebaut.
- Genutzt mit mail-archiver 2612.1 und Postgres 17. Nach Updates von mail-archiver kann sich das Datenbankschema ändern.

## Lizenz

[MIT](LICENSE)
