'use strict'
// Generate an editable OOXML package in the browser, including in the offline bundle.
function wordReport(report) {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const escape = (value) =>
    String(value)
      .replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
  const styles = [
    ['Normal', 21, '243840', false, 0, 70],
    ['Title', 36, '000000', true, 0, 150],
    ['Heading1', 27, '075E56', true, 135, 50],
    ['Heading2', 22, '193740', true, 95, 25],
    ['Note', 18, '50646B', false, 0, 50],
    ['Cell', 18, '193740', false, 25, 25],
  ]
    .map(
      ([id, size, color, bold, before, after]) =>
        '<w:style w:type="paragraph" w:styleId="' +
        id +
        '"><w:name w:val="' +
        id.replace('Heading', 'heading ') +
        '"/><w:qFormat/><w:pPr>' +
        (bold ? '<w:keepNext/>' : '') +
        '<w:spacing w:before="' +
        before +
        '" w:after="' +
        after +
        '" w:line="254" w:lineRule="auto"/>' +
        (id.startsWith('Heading') ? '<w:outlineLvl w:val="' + (Number(id.at(-1)) - 1) + '"/>' : '') +
        '</w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Heiti SC"/>' +
        (bold ? '<w:b/>' : '') +
        '<w:color w:val="' +
        color +
        '"/><w:sz w:val="' +
        size +
        '"/></w:rPr></w:style>',
    )
    .join('')
  const p = (text, style = 'Normal', keep = false) =>
    '<w:p><w:pPr><w:pStyle w:val="' +
    style +
    '"/>' +
    (keep ? '<w:keepNext/>' : '') +
    '</w:pPr><w:r><w:t xml:space="preserve">' +
    escape(text) +
    '</w:t></w:r></w:p>'
  function table(rows) {
    const n = rows[0].length
    const w = Math.floor(9600 / (n + 0.65))
    const widths = [9600 - w * (n - 1), ...Array(n - 1).fill(w)]
    return (
      '<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' +
      widths.map((v) => '<w:gridCol w:w="' + v + '"/>').join('') +
      '</w:tblGrid>' +
      rows
        .map(
          (row, i) =>
            '<w:tr><w:trPr>' +
            (i ? '' : '<w:tblHeader/>') +
            '</w:trPr>' +
            widths
              .map(
                (v, j) =>
                  '<w:tc><w:tcPr><w:tcW w:w="' +
                  v +
                  '" w:type="dxa"/><w:shd w:fill="' +
                  (!i ? 'D6ECE7' : i % 2 ? 'F1F6F5' : 'FFFFFF') +
                  '"/></w:tcPr>' +
                  p(row[j] || '', 'Cell', !i || (rows.length <= 10 && i < rows.length - 1)) +
                  '</w:tc>',
              )
              .join('') +
            '</w:tr>',
        )
        .join('') +
      '</w:tbl>'
    )
  }
  const sections = [
    ['diff', '不一致'],
    ['review', '待确认'],
    ['ok', '一致'],
    ['note', '解释性陈述'],
  ]
  let body = p('实验数据与论文结论核对报告', 'Title')
  body += p(
    '共列出 ' +
      report.rows.length +
      ' 项。' +
      sections
        .map(([key, label]) => label + ' ' + report.rows.filter((r) => r.status === key).length + ' 项')
        .join('，') +
      '。',
    'Normal',
    true,
  )
  body += p('材料　' + report.sources.join('  /  '), 'Note')
  body += p(report.method || '本地规则', 'Note')
  if (report.note) body += p(report.note, 'Note')
  body += p(
    '请优先复核不一致项。待确认表示证据不足。解释性陈述单列，不作一致性判断。报告仅覆盖选中并识别的陈述。',
    'Note',
  )
  if (report.figures?.length) {
    body += p('图片数值核对', 'Heading1')
    for (const f of report.figures) body += p([f.id, f.location, f.message].filter(Boolean).join(' · '))
  }
  if (report.gaps?.length) {
    body += p('未核对范围（不计入判断结果）', 'Heading1')
    for (const gap of report.gaps) {
      body += p(gap.label, 'Note')
      body += p(
        '起止原句　' + gap.items[0].text + (gap.items.length > 1 ? ' … ' + gap.items.at(-1).text : ''),
      )
    }
  }
  if (report.chapters?.length) {
    body += p('章节分析与实验条件', 'Heading1')
    body += p('以下为模型初读概述。数值和疑难项请看后面的逐项判断。', 'Note')
    for (const c of report.chapters) body += p(c.location + '　' + c.text, 'Normal')
  }
  for (const [key, label] of sections) {
    const rows = report.rows.filter((r) => r.status === key)
    if (!rows.length) continue
    body += p(label + '  ' + rows.length + ' 项', 'Heading1')
    for (const [i, r] of rows.entries()) {
      const t = report.tables.find((t) => t.id === r.table)
      const repeat =
        i > 0 &&
        rows[i - 1].original === r.original &&
        rows[i - 1].location === r.location &&
        rows[i - 1].table === r.table
      const location = [
        r.location ? '原句 ' + r.location : '',
        t?.title,
        t?.source ? '表格 ' + t.source : '',
        r.match,
      ].filter(Boolean)
      body += p(i + 1 + '  ' + r.subject, 'Heading2')
      if (!repeat) {
        if (location.length) body += p(location.join('  ·  '), 'Note', true)
        if (r.context) body += p('定位上文　' + r.context, 'Note', true)
        body += p('原句　' + r.original, 'Normal', true)
      }
      if (r.visual) body += p(r.visual, 'Note', true)
      if (r.statement) body += p('提取声明　' + r.statement, 'Note', true)
      body += p(
        (key === 'review' ? '待确认原因　' : key === 'note' ? '说明　' : '核对依据　') + r.detail,
        'Normal',
        rows[i + 1]?.original === r.original &&
          rows[i + 1].table === r.table &&
          rows[i + 1].location === r.location,
      )
    }
  }
  if (report.skipped?.length) {
    body += p('无需核对 · 本地筛选 ' + report.skipped.length + ' 句（未计入结果）', 'Heading1')
    for (const item of report.skipped) body += p(item.reason + '　' + item.original, 'Note')
  }
  if (report.tables.length) body += p('核对数据', 'Heading1')
  for (const t of report.tables) {
    if (t.title) body += p(t.title, 'Heading2')
    if (t.source) body += p(t.source, 'Note', true)
    const rows = t.raw.split('\n').map((row) => row.split('\t'))
    for (let j = 1; j < Math.max(2, rows[0].length); j += 7) {
      body += table(rows.map((row) => [row[0], ...row.slice(j, j + 7)]))
      body += '<w:p><w:pPr><w:spacing w:line="60" w:lineRule="exact"/></w:pPr></w:p>'
    }
  }
  const sect =
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="860" w:right="1153" w:bottom="860" w:left="1153" w:header="560" w:footer="560" w:gutter="0"/></w:sectPr>'
  const relationships = (kind, target) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
    rel +
    '/' +
    kind +
    '" Target="' +
    target +
    '"/></Relationships>'
  const files = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    '_rels/.rels': relationships('officeDocument', 'word/document.xml'),
    'word/_rels/document.xml.rels': relationships('styles', 'styles.xml'),
    'word/styles.xml': '<w:styles xmlns:w="' + ns + '">' + styles + '</w:styles>',
    'word/document.xml': '<w:document xmlns:w="' + ns + '"><w:body>' + body + sect + '</w:body></w:document>',
  }
  for (const k in files) files[k] = fflate.strToU8(xml + files[k])
  return new Blob([fflate.zipSync(files)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}
