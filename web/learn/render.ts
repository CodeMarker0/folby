import { htmlLang, type Language } from '../lang.ts'
import { svg } from '../site/render.ts'
import { copy } from '../site/content.ts'
import { examples, groups } from './examples.ts'
import { labels } from './labels.ts'
import { preview } from './preview.ts'

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// Tint the actual punctuation in the original examples without adding
// characters (or visible whitespace hints) to the text being copied.
function tint(text: string) {
  return text
    .split(/(https?:\/\/[^)]+|<\/?u>|-->|^\d+\.|\[x\]|[#*~=$!|\[\]()>`\\-]+)/gm)
    .map((part, i) => (i % 2 && !part.startsWith('http') ? '<b>' + escape(part) + '</b>' : escape(part)))
    .join('')
}

function sheet(lang: Language) {
  const c = labels[lang]
  const title = copy[lang].learn.replace('Markdown', '<em>Markdown</em>')
  const rows = Object.values(groups)
    .flatMap((keys, i) =>
      keys.map((key) => {
        const [name, tip, source, terms = ''] = examples[lang][key]
        const label = escape(name)
        const editId = 'write-' + key
        return `<article id="${key}" data-topic="${key === 'note' ? 0 : i + 1}" data-keywords="${escape(terms)}">
      <div class="usage"><h2><label for="${editId}">${label}</label></h2><p id="tip-${key}">${escape(tip)}</p></div>
      <div class="practice">
        <span class="mobile-label" aria-hidden="true">${c.source} ${svg('Pencil', 13)}</span>
        <div class="paper">
          <div class="writing">
            <pre aria-hidden="true">${tint(source)}</pre>
            <textarea name="${key}" id="${editId}" rows="1" maxlength="1500" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" aria-describedby="tip-${key} hint-${key}">${escape(source)}</textarea>
          </div>
          <button type="button" data-copy-example title="${c.copy}" aria-label="${c.copy} · ${label}">${svg('Copy', 16)}${svg('Check', 16)}</button>
          <button type="button" data-reset hidden title="${c.reset}" aria-label="${c.reset} · ${label}">${svg('RotateCcw', 16)}</button>
        </div>
        <p class="tip" id="hint-${key}" role="status"></p>
      </div>
      <div class="outcome"><span class="mobile-label" aria-hidden="true">${c.result}</span>
        <div class="result" role="group" aria-label="${c.result} · ${label}">${preview(source, lang)}</div>
      </div>
    </article>`
      }),
    )
    .join('')
  return `<div class="lesson-intro">
    <img src="/flight.svg" width="331" height="226" alt="">
    <h1>${title}</h1><p>${c.lead}</p>
  </div>
  <div class="lesson-tools">
    <div class="topics" role="group" aria-label="${c.filter}">
      ${c.categories.map((name, i) => `<button type="button" data-filter="${i}" aria-pressed="${i === 0}">${name}</button>`).join('')}
    </div>
    <label class="lesson-search">${svg('Search', 17)}<input type="search" name="q" placeholder="${c.search}" aria-label="${c.search}" autocomplete="off" spellcheck="false"></label>
  </div>
  <div class="sheet">
    <div class="columns" aria-hidden="true">
      <span>${c.usage}</span><span>${svg('Pencil', 14)}${c.source}<small>${c.edit}</small></span><span>${svg('Eye', 16)}${c.result}</span>
    </div>
    <div class="empty" hidden><p role="status">${c.noMatch}</p><button type="button">${c.showAll}</button></div>
    ${rows}
  </div>
  <div class="lesson-end"><p>${c.practice}</p><a class="button primary" href="/play">${c.next} ${svg('ArrowUpRight', 16)}</a></div>
  <div class="lesson-feedback" role="status"></div>`
}

export function lessons() {
  return (
    sheet('en') +
    (['zh', 'ja'] as const)
      .map((lang) => `<template lang="${htmlLang[lang]}">${sheet(lang)}</template>`)
      .join('')
  )
}
