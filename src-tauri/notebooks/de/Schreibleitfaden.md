# Willkommen bei Folby

Dieses Notizbuch gehört Ihnen. Öffnen Sie [Morgen am See](Morgen%20am%20See.md) und schreiben Sie einen eigenen Schluss für die Geschichte. Mit `Strg + N` beginnen Sie auf einer leeren Seite.

## Markdown ausprobieren

Klicken Sie in **diese Wörter**. Jetzt sehen Sie die Sternchen, die den Text fett setzen. Für eine Überschrift beginnen Sie eine Zeile mit `#` und einem Leerzeichen. Tippen Sie in einer leeren Zeile `/`, um eine Tabelle, eine Formel oder ein Diagramm einzufügen.

Geben Sie außerhalb des Quelltextmodus in einer eigenen Zeile `| Ort | Notizen |` ein und drücken Sie die Eingabetaste. Folby erstellt eine Tabelle und setzt den Cursor in die erste leere Zelle. Tippen Sie `$x^2$` und drücken Sie die Tabulatortaste. Die Formel erscheint und der Cursor springt in die nächste Zelle. Mit Esc kehren Sie zum Text zurück.

Mit `Alt + ↓` wählen Sie die Sprache eines Codeblocks. Wenn Sie den Block selbst schreiben, tippen Sie nach drei Backticks `py` und drücken Sie die Tabulatortaste, um den Namen Python zu vervollständigen.

## Im Dokument navigieren

Klicken Sie in der **Gliederung** auf eine Überschrift, um zu ihr zu springen. Per Rechtsklick können Sie den gesamten Abschnitt mit allen Unterpunkten verschieben.

| Aktion | Windows und Linux |
| --- | --- |
| Ordner öffnen | Strg + Umschalt + O |
| Dokument speichern | Strg + S |
| Schnell öffnen | Strg + Q |
| Drucken | Strg + P |
| Befehlspalette | Strg + Umschalt + P |
| Ordner durchsuchen | Strg + Umschalt + F |
| Quelltextmodus umschalten | Strg + / oder Strg + E |
| Fokusmodus | F8 |

Auf dem Mac verwenden Sie für die meisten Tastenkürzel die Befehlstaste statt Strg. Mit `⌃Q` öffnen Sie die Schnellsuche, mit `⌥⌘F` die Funktion zum Suchen und Ersetzen und mit `⌘P` den Druckdialog.

## Von der Notiz zum fertigen Text

Klicken Sie auf das Diagramm, um seinen Quelltext zu bearbeiten. Mit Esc kehren Sie zur Vorschau zurück. Folby zeichnet Mermaid-Diagramme auch ohne Internetverbindung.

```mermaid
flowchart LR
  A[Notizen] --> B[Entwurf]
  B --> C[Überarbeitung]
  C --> D[Veröffentlichung]
```

## Bilder und Datenschutz

Speichern Sie das Dokument, bevor Sie einen Screenshot einfügen. Folby legt eine Kopie im Ordner `assets` neben der Datei ab. Bilder können Sie auch direkt in Tabellenzellen einfügen.

Bilder von öffentlichen HTTPS-Adressen werden automatisch geladen, sobald sie in die Nähe des sichtbaren Bereichs kommen. Der Bilderdienst sieht dabei Ihre IP-Adresse und die angeforderte Bildadresse einschließlich der Abfrageparameter. Bevor Sie ein Dokument aus unbekannter Quelle öffnen, können Sie unter **Einstellungen → Bild** die Option **Bilder aus dem Internet automatisch laden** ausschalten.

Per Rechtsklick können Sie ein Bild zum eingerichteten Bilderdienst hochladen. Das Original kann Metadaten wie den Aufnahmeort enthalten. Beim Offline-Export werden keine Bilder aus dem Internet geladen.

## Eine Kopie weitergeben

Öffnen Sie die Geschichte vom See und drücken Sie `Strg + Umschalt + J`. Die **Vorabprüfung** prüft lokale Verweise und Links zu Überschriften. Wählen Sie **Mit Bildern verpacken** und prüfen Sie die Dateiliste, bevor Sie das ZIP-Archiv speichern. Wer das Archiv erhält, kann es vollständig entpacken und `article.md` mit den lokalen Bildern öffnen.

Für eine Lesefassung im Browser wählen Sie **Als HTML exportieren**. Für eine druckfertige Fassung nutzen Sie unter Windows **Als PDF exportieren**. Auf anderen Systemen wählen Sie im Druckdialog die Ausgabe als PDF.

## Einen Absatz wiederherstellen

Öffnen Sie nach einigen gespeicherten Änderungen **Weitere Aktionen → Versionsverlauf**. Vergleichen Sie eine frühere Version mit dem aktuellen Text. Markieren Sie die gewünschte Stelle und klicken Sie auf **Auswahl wiederherstellen**. Mit `Strg + Z` machen Sie die Wiederherstellung rückgängig. Erst wenn Sie speichern, ändert sich die Originaldatei.

Prüfen Sie nach einem unerwarteten Programmende die wiederhergestellten Entwürfe. Hat eine andere Anwendung die Datei geändert, können Sie mit **Speichern unter** beide Fassungen behalten. Entwürfe und Versionsverlauf werden lokal und unverschlüsselt gespeichert. Legen Sie zusätzlich eine unabhängige Sicherungskopie an.
