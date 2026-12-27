import MarkdownIt from 'markdown-it'
import { htmlLang, languages, localizedFile, type Language } from './lang.ts'
import { repository } from './release.ts'

const markdown = new MarkdownIt({ html: false, linkify: false })
markdown.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  const href = String(tokens[i].attrGet('href') ?? '')
  if (href && !/^(?:[a-z][a-z0-9+.-]*:|[\/#])/i.test(href)) {
    tokens[i].attrSet('href', repository + '/blob/master/' + href.replace(/^\.\//, ''))
  }
  return renderer.renderToken(tokens, i, options)
}

// Render Markdown at build time. Only /changelog carries the translations.
export function changelog(read: (path: string) => string) {
  const versions: string[] = []
  const render = (lang: Language) => {
    const file = localizedFile('CHANGELOG', lang)
    const sections = read(file).split(/^## /m).slice(1)
    if (!sections.length) throw Error('Missing release notes in ' + file)
    const ids = sections.map((section) => {
      const [title, ...body] = section.split(/\r?\n/)
      const version = title.split(' ')[0]
      if (!/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/.test(version) || !body.join('').trim())
        throw Error('Invalid release entry in ' + file + ' ' + title)
      return version + '@' + (title.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? '')
    })
    if (lang === 'en') versions.push(...ids)
    if (new Set(ids).size !== ids.length || versions.join('|') !== ids.join('|'))
      throw Error('Release versions or dates differ in ' + file)
    return markdown.render('## ' + sections.join('## '))
  }
  return (
    render('en') +
    (Object.keys(languages) as Language[])
      .filter((lang) => lang !== 'en')
      .map((lang) => `<template lang="${htmlLang[lang]}">${render(lang)}</template>`)
      .join('')
  )
}
