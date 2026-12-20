import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { tags as t } from '@lezer/highlight'
import { GFM } from '@lezer/markdown'

import { extras } from '../markdown-syntax'
export { extras } from '../markdown-syntax'
export const markdownSupport = markdown({
  extensions: [GFM, extras],
  codeLanguages: languages,
  addKeymap: false,
  completeHTMLTags: false,
})

// Class-based tags keep color changes in CSS, including dark mode. The
// Markdown presentation lives in the view layer, separate from source syntax.
export const highlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.heading], class: 'qy-token-heading' },
    { tag: [t.processingInstruction, t.meta], class: 'qy-token-mark' },
    { tag: [t.link, t.url], class: 'qy-token-link' },
    { tag: [t.strong], class: 'qy-token-bold' },
    { tag: [t.emphasis], class: 'qy-token-italic' },
    { tag: [t.monospace], class: 'qy-token-code' },
    { tag: [t.keyword, t.modifier, t.operatorKeyword], class: 'qy-token-keyword' },
    { tag: [t.number, t.bool, t.atom, t.literal], class: 'qy-token-number' },
    { tag: [t.string, t.regexp, t.special(t.string)], class: 'qy-token-string' },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], class: 'qy-token-fn' },
    {
      tag: [t.className, t.typeName, t.tagName, t.attributeName, t.propertyName],
      class: 'qy-token-type',
    },
    { tag: [t.comment, t.lineComment, t.blockComment], class: 'qy-token-comment' },
  ]),
)
