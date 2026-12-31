# Folby changelog

**English** · [简体中文](CHANGELOG.zh-CN.md) · [日本語](CHANGELOG.ja.md)

## 1.2.2 · 2026-12-31

- In live preview, files with YAML front matter now open with Document properties collapsed. Start typing in the body or click Document properties to edit the YAML.
- If the file contains only properties, the first keystroke starts a new line below them. Cancelling an input method composition or undoing the first edit restores the original file.
- Backspace at the start of the body reveals the properties before deleting the separator. Reopening a long document at the top preserves the space above the first line.
- The website now demonstrates highlighting text, moving table columns and switching to Markdown source in English, Simplified Chinese and Japanese.

## 1.2.1 · 2026-12-27

- Closing the last tab now leaves the window open without creating another untitled document. Start a new document, open a file or folder, or return to a recent file.
- Toggle bold, italic, strikethrough and highlight independently before typing. Folby adds Markdown markers only when you enter text. Press Esc to clear pending styles.
- Turning a style off at the end of a passage preserves the text you just formatted. Backspacing through a freshly formatted run also clears its automatic markers. Both fixes work in table cells.
- When using an input method, Folby waits for the committed text before applying styles. Cancelling a composition leaves no stray markers. Undo removes the committed text and its formatting together.

## 1.2.0 · 2026-12-26

- Drag the dotted handles to reorder table rows and columns in live preview. The header stays at the top. Column titles, alignment, equations and pictures move with their content. In a cell, use Alt + Shift + an arrow key, or Option + Shift on macOS.
- Column widths adapt to visible text. Short IDs leave room for longer descriptions. Columns stay steady during typing and IME composition, then resize when you leave the cell.
- Move images between paragraphs and table cells without moving the original files. Preview the drop location, press Esc to cancel or undo a move in one step.
- Windows installers and portable ZIPs now come in x64 for Intel and AMD, and ARM64 for Windows on Arm. Updates keep the installed architecture. To switch from x64 on an Arm PC, save your work, quit Folby and run the ARM64 installer.

## 1.2.0-rc.3 · 2026-12-26

- Added native ARM64 Windows installers and portable ZIPs alongside x64. Check **Settings → System → About → System type** in Windows.
- Kept adaptive table columns, row and column reordering and image drag-and-drop from RC2. Use copies of your documents for testing.
- Updates match the installed architecture. Save your work and quit before switching from x64 to ARM64. This preview was distributed through GitHub only.

## 1.2.0-rc.2 · 2026-12-26

- Table widths now follow visible content. A long link destination no longer widens a column that displays a short label.
- Column widths stay fixed while you type or compose text. When you move a column, its width and alignment move with it.
- Narrow windows keep horizontal scrolling inside the table. Automatic sizing leaves Markdown unchanged. This build includes the drag controls from RC1.

## 1.2.0-rc.1 · 2026-12-26

- Drag a row from its left edge or a column from above. Header cells, alignment, formulas and images travel with their columns.
- Drag an image between paragraphs, inline text and table cells. Only its Markdown reference moves. Click the image to edit its markup.
- Added drop indicators, automatic scrolling near the edges, Esc to cancel and single-step undo. Animations follow the system preference for reduced motion.
- In a cell, press Alt + Shift + an arrow key to move a row or column. Use Option + Shift on macOS. Test on copies of your documents.

## 1.1.9 · 2026-12-25

- Live preview hides empty anchors such as `<a id="concepts"></a>` and `<a name="concepts"></a>`. Internal links, document checks and HTML export recognize them.
- Text wraps while you edit a table cell. Click a formula or image to select just its Markdown.
- Fixed headings slipping out of view after a jump in a long document and focus loss while editing long links.
- Launched the [Folby website](https://folby.byterunning.cn/) and [browser editor](https://folby.byterunning.cn/play). No login is required. Export your documents and pictures before clearing site data.

## 1.1.8 · 2026-12-24

- Fixed headings, tables and paragraphs occasionally reverting to raw Markdown after paging or navigating the outline in a long document.
- Reduced scroll jumps around tall tables and code blocks.
- Tall Mermaid diagrams now expand to their full height and scroll with the document. You can still zoom in.
- Updated the English, Chinese and Japanese guides and Windows screenshots.

## 1.1.7 · 2026-12-22

- Folby reopens after you select **Install update** and installation succeeds. Session restore brings back your documents. This also works when upgrading directly from 1.1.6 on Windows.
- If the installer cannot start, the window and edits stay open. Retry from the update panel.

## 1.1.6 · 2026-12-22

- Remember window position, size and maximized state. Move the window back on screen if a monitor is disconnected.
- Keep your reading position when switching between source, live preview and themes. Tall tables use the current row as a reference.
- Find, highlight and edit search results directly in rendered tables, including results from folder searches.
- Use Ctrl + P to print and Ctrl + Q for Quick Open. Windows keeps Ctrl + Alt + P for PDF export. On macOS, use ⌘P to print and ⌃Q for Quick Open.
- Fixed heading and line number alignment after font changes. The Microsoft Store edition uses Store-managed updates.

## 1.1.5 · 2026-12-21

**Save drafts as files and back up your data before upgrading.** The new Folby application identifier and data directories do not automatically import earlier preferences, drafts or history. Existing Markdown files open normally. The Linux package and command are now `folby`. Portable builds use `FolbyData`.

- Installed copies download updates in the background and install only when you select **Install update**. Quitting leaves an update pending. Portable copies offer a download link.
- Backspace after inserting an image removes its reference and automatic spacing in one undoable action. The original file stays on disk.
- Outline jumps place the heading near the top of the window. Tabs hide Markdown extensions and show the full path on hover.
- Reduced the Windows disk cache, simplified update preferences and added a GitHub link to **About Folby**.

## 1.1.4 · 2026-12-20

- Added Traditional Chinese, Korean, German, Spanish, French, Brazilian Portuguese and Russian, bringing the interface to ten languages. Choose a language under **Settings → Appearance**. Press F1 for the matching guide. Language packs load offline on demand.
- Inactive tabs release syntax trees and layout caches while keeping edits, cursor position and undo history.
- Long documents update word counts and outlines incrementally, reducing repeated work during IME composition.
- Fixed cursor jumps after switching languages. Improved settings and revision comparison in small windows.

## 1.1.4-rc.2 · 2026-12-20

- Added seven languages to the interface, native menus, Windows installer and F1 guides. The new languages are Traditional Chinese, Korean, German, Spanish, French, Brazilian Portuguese and Russian.
- Match regional language preferences, load packs offline and keep separate sample notebooks for each language.
- Fixed occasional cursor jumps after a language change. Improved preferences, untitled tabs and counters in small windows.

## 1.1.4-rc.1 · 2026-12-20

- Reuse recently edited documents and statistics when switching tabs. Update counts and headings only where content changed.
- Release syntax and layout caches for inactive documents while preserving edits, selection, search and undo history.
- Combine Chinese IME candidate updates to reduce repeated copies of long documents.

## 1.1.3 · 2026-12-20

- Table cells now support inserted and pasted pictures, reference images and KaTeX equations. Click a cell to edit Markdown and leave it to see the preview.
- Public HTTPS images load near the viewport in paragraphs and cells. Folby reuses previews, retries after reconnecting and lets you disable automatic loading under **Settings → Image**.
- Code blocks number logical lines from 1. Wrapped lines keep one number. A line after the closing fence accepts mouse clicks, arrow keys and IME input.
- Shortened settings hints in English, Chinese and Japanese. Fixed retries after interrupted Windows registration.
- Included the beta's language picker, native Windows PDF export, upgrade protection and signed updates. Windows publisher signing and macOS signing and notarization remained unavailable.

## 1.1.3-beta.2 · 2026-12-20

- Added searchable code languages, aliases and keyboard selection. Fixed duplicate blocks, leftover input boxes after deletion and lost text on undo.
- Windows exports multi-page PDFs using the document title, without the print date, window title or local address. Fixed an extra blank page at the end and kept system printing available.
- Windows upgrades prepare files before uninstalling the old version and reinstall in the same folder. Added checks for a running app and rollback after failure.
- Introduced six-hour checks for stable updates, signature verification and installation on exit. Portable builds use manual downloads. Automatic updates can be disabled.
- Version tags now trigger builds for three platforms, a GitHub release and a SHA-256 list. This beta lacked Windows and Apple publisher signatures and macOS notarization.

## 1.1.2 · 2026-12-20

- Fixed the first character being overwritten in a missing cell of a short table row. Undo, source switching and alignment changes now preserve focus, selection and entered spaces.
- Prevented concurrent Save As, Open and Rename operations across tabs from overwriting one another. Late reads no longer take over a new tab.
- Retry failed draft writes and cleanup on the next sync. Read intact recovery files even when renaming fails. Accept older settings and drafts with a UTF-8 BOM.
- Check for running instances before installing or uninstalling on Windows. Uninstall keeps user data by default and asks again before removing it.

## 1.1.1 · 2026-12-20

- Added Ctrl + / to switch source mode, or ⌘ + / on macOS. Ctrl + E still works.
- In live preview, press Enter after `| Name | Notes |` to create a table and move into its first data cell.
- Source mode distinguishes all six heading levels by size and line height while keeping the Markdown editable.
- Cells support single-line quotes, reference links and footnotes. Click to edit, or use Ctrl-click or ⌘-click to follow a link or footnote.
- Released the source under the MIT License.

## 1.1.0 Release candidate · 2026-12-20

### Preparing a document for sharing

- Press Ctrl + Shift + J to check local images, heading links, code fences and Mermaid diagrams. Jump to a problem or choose a replacement image.
- Bundle the document and available local images in a ZIP. Open `article.md` after extracting it. The original document and references to remote images, missing files and other documents remain unchanged.
- Select individual passages to restore from history, keep other changes and undo a restoration in one step.

### Writing

- Added Simplified Chinese, English, Japanese and system language detection. Language changes preserve edits. F1 opens the matching guide.
- Each document remembers folded outline branches. Drag to reorder tabs or press Ctrl + Shift + T to reopen a recently closed file.
- Preview, zoom and export ten types of Mermaid diagram offline. Remote image loading can be authorized separately. Check the destination and private metadata before uploading pictures to PicGo or an HTTPS host.
- Fixed leftover pinyin, lost table selections on IME cancellation and misplaced cursors after undo. Long Chinese lines wrap in segments without changing logical lines on disk.

### Upgrading and compatibility

1. Save your work, exit and back up personal files and data. Windows installed copies keep using `%LOCALAPPDATA%\studio.folby.writer`. Keep user data when uninstalling the previous version.
2. Extract portable builds into a writable folder. Copy the backed-up `FolbyData` beside the executable before first launch. Existing image paths still work. New pasted images use the `folby-` prefix.
3. Linux keeps the `folby` package and command. macOS targets 13.3 or later. This release provided only source and packaging configuration for macOS.
4. Check recent files, history and drafts after upgrading. To roll back, save pending edits as Markdown, exit and start the older app with a separate backup of its data.

### Known limitations

- When restoring many long documents, the current document appears first. Other files load when selected. Repeated switching was slower than in 1.0, and switching between heading-heavy documents on Linux could increase memory use.
- The Windows installer was unsigned. macOS had not been tested on hardware. See the [test report](docs/TESTING.md) for platform coverage and measurements.

## 1.0.0

Introduced live Markdown editing, source mode, section reordering, Chinese typography suggestions, local history, draft recovery, standalone HTML export and system printing.
