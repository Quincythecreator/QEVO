# Notion-Wissen

Ein Community-Plugin für LearnHarness: Lehrer, Prober und Üben lesen den Schulstoff aus der Notion-Datenbank „Wissen“. Notion bleibt die einzige Quelle für den Stoff, LearnHarness die einzige für den Lernstand. Das Plugin liest nur. Es schreibt nichts nach Notion und nichts in die Lerndaten.

## Was die Agenten bekommen

Solange Notion verbunden ist, haben `prober`, `teacher` und `practice` 2 Werkzeuge und eine kurze Anweisung dazu ([`src/tools.ts`](src/tools.ts)):

| Werkzeug | Liefert |
| --- | --- |
| `notion_wissen_list` | Lernseiten und Fachwortseiten eines Fachs mit Name, Thema, Kernsatz und ID. Standard: nur die Seiten für die nächste Klausur. Ohne Fach: alle Fächer mit Seitenzahl. |
| `notion_wissen_read` | Den Inhalt der genannten Seiten als Markdown, höchstens 12 je Aufruf. |

Jeder Aufruf liest Notion neu. Eine neue oder geänderte Seite ist darum beim nächsten Aufruf da, ohne Abgleich und ohne Zwischenspeicher.

**Für die nächste Klausur** zählt jede Lernseite, deren Formel „Klausur“ den Text „steht an“ trägt, und jede Fachwortseite mit demselben Thema wie eine dieser Lernseiten. Fachwortseiten hängen in Notion an keinem Termin, darum läuft ihre Zuordnung über das Thema.

`notion_wissen_read` liest nur Seiten, die `notion_wissen_list` vorher gezeigt hat. So erreichen die Werkzeuge nur „Wissen“, auch wenn die Notion-Verbindung mehr öffnen darf.

## Einrichten

1. In Notion unter [notion.so/profile/integrations](https://www.notion.so/profile/integrations) eine interne Verbindung anlegen, nur mit dem Recht „Inhalte lesen“.
2. Der Verbindung Zugriff auf die Seite geben, unter der „Wissen“ und „Termine“ liegen. Die Formel „Klausur“ rechnet mit „Termine“, darum braucht die Verbindung auch dort Zugriff.
3. Das Plugin bauen und installieren (unten), in LearnHarness unter **Settings → Community plugins** einschalten.
4. In den Einstellungen des Plugins den Schlüssel der Verbindung und den Link oder die ID der Datenbank „Wissen“ eintragen. **Verbindung prüfen** zeigt je Fach, wie viele Seiten zur nächsten Klausur zählen.

Der Schlüssel liegt als Klartext in `<Plugin-Daten>/config.json`, lesbar nur für den Besitzer der Datei, so wie die API-Schlüssel der App. Er geht ausschließlich an `api.notion.com`. Die Einstellungen zeigen ihn nach dem Speichern nicht wieder an.

## Benutzen

**Üben** oder **Teach** starten und das Fach nennen, z. B. „Rechnungswesen, nächste Klausur“. Der Agent holt die Liste, liest die Lernseiten und stellt Aufgaben aus ihrem Inhalt.

## Bauen und installieren

```sh
npm run sdk && npm ci
npm run install:local -- "<plugins-directory>"
```

`<plugins-directory>` steht in LearnHarness unter **Settings → Community plugins**. Nach einem Update LearnHarness neu starten.

## Tests

Die Tests liegen bei denen der App und laufen mit ihnen: [`tests/notion-wissen-plugin.test.ts`](../../tests/notion-wissen-plugin.test.ts). Sie fahren die Werkzeuge gegen eine nachgebaute Notion-Schnittstelle; ein Lauf gegen das echte Notion gehört nicht dazu.

## Spalten in Notion

Das Plugin erwartet in „Wissen“ die Spalten „Zentrale“, „Typ“ (mit „Lernseite“ und „Fachwort“), „Thema“, „Kurz gesagt“, „Andere Namen“ und die Formel „Klausur“. Die Namen stehen an einer Stelle, oben in [`src/notion.ts`](src/notion.ts).

## Lizenz

AGPL-3.0-only, wie LearnHarness.
