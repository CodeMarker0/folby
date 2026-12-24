import { describe, expect, it } from 'vitest'
import { analyze, countWords } from '../src/analysis'
import { asSettings, equalPath, relativeDoc, proposedName } from '../src/document'

describe('文档信息', () => {
  it('中文、数字与英文单词混排，链接仅计算文本', () => {
    expect(countWords('湖上 ABC 2 [中文](assets/a.png)')).toBe(6)
    expect(countWords('- [x] 阅读\n- [ ] writing')).toBe(3)
  })
  it('保留标题的字符位置，忽略代码块、数学公式里的井号与任务', () => {
    const input = [
      '# 你好',
      '- [ ] 项目',
      '- [x] 完成',
      '~~~js',
      '# hidden',
      '- [ ] other',
      '~~~',
      '$$',
      '# none',
      '$$',
      '## English **name**',
      '标题',
      '----',
    ].join('\n')
    const s = analyze(input)
    expect(s.headings.map((h) => h.label)).toEqual(['你好', 'English name', '标题'])
    expect(s.headings.map((h) => h.pos)).toEqual([0, input.indexOf('##'), input.indexOf('标题')])
    expect(s.done).toBe(1)
    expect(s.total).toBe(2)
  })
  it('解析相对路径，拒绝协议和绝对链接', () => {
    expect(relativeDoc('C:/notes/清晨.md', '../小说/1.md#story')).toBe('C:/小说/1.md')
    expect(relativeDoc('/a/n.md', '子目录/哈%20哈.md')).toBe('/a/子目录/哈 哈.md')
    for (const target of ['javascript:a.md', 'file:///x.md', '/x.md', '//server/a.md', 'tool.exe']) {
      expect(relativeDoc('C:/path/doc.md', target)).toBeUndefined()
    }
  })
  it('旧配置可迁移，不接受损坏的极端值', () => {
    const settings = asSettings({ width: 'a', theme: 'bad', fontSize: 740, opened: [{}, 'abc'] })
    expect(settings.fontSize).toBe(28)
    expect(settings.theme).toBe('light')
    expect(settings.width).toBe(720)
    expect(settings.opened).toEqual(['abc'])
  })
  it('建议文件名移除禁止字符', () => {
    expect(proposedName('# 春*天?', '新文件')).toEqual('春天.md')
    expect(equalPath('C:/x/notes.md', 'C:\\x\\notes.md')).toBe(
      typeof navigator === 'undefined' || navigator.platform.startsWith('Win'),
    )
    if (typeof navigator !== 'undefined' && !navigator.platform.startsWith('Win'))
      expect(equalPath('/home/a.md', '/home/A.md')).toBe(false)
  })
})
