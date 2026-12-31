# Folby User Guide

Folby edits local Markdown files. Your text, recovery drafts and version history live on your computer. The formatted view and source mode share a single undo history.

## Start writing

Microsoft Store manages updates for the Store edition. Store and GitHub builds keep separate settings, drafts and history. Both open the same Markdown files. Save your documents outside the app folder before resetting or removing the app.

On Windows, check **Settings → System → About → System type**. Run `Folby_1.2.2_x64-setup.exe` on Intel or AMD and `Folby_1.2.2_arm64-setup.exe` on Windows on Arm. Updates keep the installed architecture. To switch from x64 on Arm, save your work, quit Folby and run the ARM64 installer. For a portable copy, extract the matching ZIP into a writable folder and run `Folby.exe`. Keep `Folby.portable` and all bundled files in place. The package is unsigned. It uses Microsoft WebView2. Installing the runtime requires a connection if the machine lacks it.

**Windows upgrades and removal** Save your work and close all copies of Folby, including portable ones. Run the new installer in the same location. The installer and uninstaller stop if the editor is still open in your session. A normal uninstall keeps local data. If you select **Delete the application data** and confirm, the entire starter notebook, including your own files there, recovery drafts, history and settings will be permanently deleted. Save important files to your Documents folder first. Choose **No** to keep your data and continue uninstalling.

On Ubuntu 22.04 x64, use `sudo apt install ./Folby_1.2.2_amd64.deb` and run `folby`. The universal macOS DMG targets macOS 13.3 and later. The macOS build has no Developer ID signature or notarization.

**Updates** Installed copies check for new releases and verify the download. Select **Install update** in the menu, Settings or About when ready. After installation Folby reopens and follows your session restore preferences. Quitting alone leaves the update pending. Portable copies offer a download link. Turn automatic checks off in Settings → Storage.

After three backticks, type a language such as py and press Tab to complete it. Use Alt + Down inside a code block to change the language. Backspace removes both ends of an empty block. Line numbers restart at 1 in each block and stay out of copied code. Press Ctrl + Enter to continue on the line after the closing fence.

Folby follows your system language by default. Choose **Settings → Appearance → Language** to switch to English, Simplified or Traditional Chinese, Japanese, Korean, German, Spanish, French, Brazilian Portuguese or Russian. Changing the language keeps your text and undo history intact. Press F1 to open a guide in the chosen language. Use the command palette to open the corresponding sample folder. Samples are editable. Save personal work in a separate folder.

Closing the last tab leaves the window open. Pick a recent document, open a folder or press Ctrl + N to start writing. With session restore enabled, Folby remembers the empty workspace at the next launch.

Choose bold, italic, strikethrough or highlight before typing. You can combine them, toggle them individually or press Esc to clear pending styles. Markdown markers appear when you type. Turning a style off at the end of a span keeps the preceding text intact. Select existing text to change its formatting.

| Action | Windows and Linux |
| --- | --- |
| New document, open, save | Ctrl + N, Ctrl + O, Ctrl + S |
| Open folder, save as | Ctrl + Shift + O, Ctrl + Shift + S |
| Quick open, command palette | Ctrl + Q, Ctrl + Shift + P |
| Find, replace, search saved files | Ctrl + F, Ctrl + H, Ctrl + Shift + F |
| Source mode, focus, typewriter | Ctrl + /, F8, F9 |
| Go to heading, go to line | Ctrl + Shift + G, Ctrl + G |
| Close or reopen a tab | Ctrl + W, Ctrl + Shift + T |
| Check before publishing | Ctrl + Shift + J |
| Print | Ctrl + P |
| Export PDF (Windows) | Ctrl + Alt + P |

On macOS, most commands use Command instead of Ctrl. Use ⌃Q for quick open, ⌥⌘F for replace and ⌘P for print. Control + Tab cycles tabs.

## Structure a draft

Toggle source mode with **Ctrl + /** (⌘ + / on Mac). Ctrl + E still works. Headings keep their hierarchy while Markdown markers and line numbers remain visible.

Place `<a id="concepts"></a>` or `<a name="concepts"></a>` before a passage. Click `[Concepts](#concepts)` in the formatted text to jump there. Empty anchors are hidden until you switch to source mode. Give each anchor a unique name.

Columns adapt to their visible contents, leaving more room for long descriptions. Widths stay fixed while you type and adjust when you leave the cell. Text wraps without splitting the Markdown row. Click a formula to select the expression or an image to select its markup. Press Tab to see the formatted cell again.

**Move rows, columns and images.** Hover over a cell and drag the dotted handle on the left of the row or above the column. Release at the insertion line. The header stays at the top. Each column keeps its heading and alignment. While editing a cell, use Alt + Shift + an arrow key (Option + Shift on Mac).

Drag a standalone image above or below a paragraph, an inline image between words, or an image to either side of a cell’s contents. Only the Markdown reference moves. The file stays in place. Press Esc to cancel a drag or Ctrl + Z (⌘Z on Mac) to undo it.

In formatted mode, type `| Name | Notes |` on its own line and press Enter at the end. Folby inserts the separator and focuses the first empty cell. In source mode, Enter inserts a line break. Cells preview links, reference links and footnotes. Ctrl-click or ⌘-click to follow them. A cell beginning with `> Quote` displays a single-line quotation in Folby.

Type `/` on an empty line to insert a list, math, a table or a Mermaid diagram. Tall diagrams scroll with the text. Use the zoom button in the upper right to inspect details. Click a rendered item to edit its Markdown. In a table, click a cell to paste an image, use the image toolbar button or type a formula. Use `$x^2$` inline or `$$x^2$$` for a whole cell. Tab and Shift + Tab move between cells and reveal the preview. Escape returns to the document. Select a heading in the outline to jump there. Use the disclosure arrow to fold a branch. Right-click a heading to copy or move the section together with all its subheadings.

The editor accepts UTF-8 text up to 32 MiB and preserves a UTF-8 BOM and conventional line endings. Layout for very long lines can be split on screen without inserting newlines into the file. Large tables and unsupported syntax may remain visible as source.

## Take your pictures with you

Save your article first, then paste a screenshot or drop a picture into the editor. Folby copies it into an adjacent `assets` folder. Each image can be up to 16 MiB. PNG, JPEG, WebP, GIF, AVIF and BMP are supported subject to format, pixel and animation limits.

Open **Export → Preflight** to check local references, heading links, document structure and diagrams. Select a finding to visit the source. Use the replacement action beside an unreadable image to pick a new file. External sites are never contacted during a check.

Choose **Export Markdown with images** to review the bundle. Check that all listed images may be shared. The ZIP contains `article.md` and copies of up to 512 local images, up to 256 MiB combined. Only image references in the copy change. Other documents, missing files and external resources are excluded. Original URLs, comments and metadata can remain in the text. Extract the entire ZIP before opening it.

On Windows, choose Export PDF to use the document heading as the suggested file name and omit browser headers and footers. Use system printing for paper. On other platforms, save as PDF from the system print dialog. Mermaid diagrams render offline. Unsupported syntax or unsafe directives fall back to source.

## Optional image hosting

By default, images stay local. Right-click a picture to preview it or upload it to your configured host. In **Settings → Image**, choose a running local PicGo service or a public HTTPS multipart endpoint. For PicGo, set the local port. The standard port is 36677. For multipart, the default field is `file`. A response such as `{"data":{"url":"https://cdn.example.com/lake.webp"}}` uses the response path `data.url`.

Use an endpoint without embedded secrets or a query string. Enter any Bearer token in the confirmation dialog for that upload. The original picture, including metadata, will be sent. You can undo the link change. The host retains its uploaded copy.

Public HTTPS images in the text and tables load automatically as they approach the viewport. Image hosts receive your IP and the requested image path, including query parameters. Turn this off in Settings → Image before opening untrusted documents. Failed previews retry when you reconnect. You can also right-click to retry. Switching documents clears the temporary previews. Offline exports do not download remote images.

## Protect your work

Autosave is off by default. It can write changes to existing files after two seconds without typing. Unsaved drafts are kept locally for crash recovery. After a crash, inspect recovered tabs before saving. If another program modified or deleted a file, use Save as to preserve your changes before deciding what to keep.

Open **More actions → Version history**. Compare an earlier save with the current document. Select the passages to recover and click **Restore selected**. Ctrl + Z reverses the entire recovery. You can also open a snapshot in its own tab. A manual save is required to write a recovery back to disk.

Folby keeps up to 40 earlier versions per document, subject to a global limit of 2,048 snapshots and 128 MiB. Drafts and history are unencrypted. On Windows, Folby uses `%LOCALAPPDATA%\studio.folby.writer` or the portable `FolbyData` folder. Version 1.1.5 uses new data folders. Before upgrading from 1.1.4 or earlier, save your drafts as files and back up your old data. Settings, drafts and history do not migrate automatically.
