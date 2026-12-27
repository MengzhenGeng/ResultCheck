'use strict'
// File readers return editable candidates. The original file is never modified.
const part = (label, text) => ({ label, text })
const gridText = (rows) =>
  rows.map((row) => row.map((s) => String(s).replace(/[\r\n\t]/g, ' ')).join('\t')).join('\n')
function candidates(lines, label, strict = false) {
  const out = []
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i].trim()
    if (strict && /^(?:fig(?:ure)?\.?|图)\s*\d+[.:：\s]/i.test(line)) continue
    if (!line || line.length > 500 || /^[|:\s-]+$/.test(line)) continue
    const sep = ['\t', '|', ',', '，', ';'].find((x) => line.includes(x))
    if (!sep && /[。！？!?]$|\d[.)%]$|[（(]\d+\.\d+[)）]/.test(line)) continue
    let h
    try {
      h = fields(line, sep)
    } catch {
      continue
    }
    if (h.length < 2 || h.length > 100 || h.slice(1).some(val)) continue
    if (
      strict &&
      !/^(model|method|algorithm|dataset|group|configuration|modality|variant|配置|模态|模型|方法|组别|时间|数据集)$/i.test(
        h[0],
      ) &&
      !h.slice(1).some((x) => Object.hasOwn(aliases, metricName(x)))
    )
      continue
    const rows = [h]
    let end = i
    for (let j = i + 1; j < lines.length && j <= i + 20001; j++) {
      const str = lines[j]
      if (/^\s*\|?[:| -]*-{2,}[:| -]*$/.test(str)) {
        end++
        continue
      }
      let a
      try {
        a = fields(str, sep)
      } catch {
        break
      }
      if (sep === '\t')
        a = a.map((x, k) => (k && /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(x) ? x.replaceAll(',', '') : x))
      if (!sep && a.length > h.length) a = [a.slice(0, 1 - h.length).join(' '), ...a.slice(1 - h.length)]
      if (a.length !== h.length || !a.slice(1).some(val) || (strict && a[0].length > 45)) break
      rows.push(a)
      end++
    }
    if (rows.length > 1) {
      out.push({
        ...part(label + ' · ' + rows[1][0] + ' 等 ' + (rows.length - 1) + ' 行', gridText(rows)),
        start: i,
        end,
      })
      i = end
    }
    if (out.length >= 100) break
  }
  return out
}
function xmlReader(data, kind) {
  let bytes = 0
  const files = fflate.unzipSync(data, {
    filter: (f) => {
      const ok =
        kind === 'docx'
          ? f.name === 'word/document.xml'
          : /^xl\/(?:worksheets\/sheet\d+|workbook|sharedStrings|styles)\.xml$/.test(f.name) ||
            f.name === 'xl/_rels/workbook.xml.rels'
      if (ok && (bytes += f.originalSize) > 40 * 1024 * 1024) throw Error('解压内容超过 40 MB。')
      return ok
    },
  })
  return (name) => {
    if (!files[name]) return null
    const s = fflate.strFromU8(files[name])
    if (s.includes('<!DOCTYPE')) throw Error('不支持含 DTD 的文件。')
    const xml = new DOMParser().parseFromString(s, 'application/xml')
    if (xml.querySelector('parsererror')) throw Error('文件结构损坏。')
    return xml
  }
}
const nodes = (p, n) => Array.from(p?.getElementsByTagNameNS('*', n) || [])
const txt = (p) =>
  nodes(p, 't')
    .map((t) => t.textContent)
    .join('')
// Only split repeated, explicitly merged subcolumns. A missing cell must not shift a value to a different condition.
function wordPanels(rows, header) {
  const [head, second] = rows
  const spans = nodes(header, 'tc').map((c) => Number(nodes(c, 'gridSpan')[0]?.getAttribute('w:val') || 1))
  const stride = spans[1]
  if (
    rows.length < 3 ||
    spans[0] !== 1 ||
    !(stride >= 2 && stride <= 12) ||
    !spans.slice(1).every((x) => x === stride) ||
    !rows.slice(1).every((r) => r.length === 1 + (head.length - 1) * stride)
  )
    return null
  const names = second.slice(1, 1 + stride).map((s) =>
    s
      .trim()
      .replace(/^(?:方案|scheme\s+)\s*/i, '')
      .toUpperCase(),
  )
  if (
    new Set(names).size !== stride ||
    names.some((x) => !/^(?:[A-Z]|\d+)$/.test(x)) ||
    !second.slice(1).every((x, i) => x.trim() === second[1 + (i % stride)].trim())
  )
    return null
  return names.map((panel, j) => ({
    panel,
    grid: [head, ...rows.slice(2).map((r) => r.filter((_, k) => k === 0 || (k - 1) % stride === j))],
  }))
}
function word(data, left, blocks) {
  let tableNumber = 0
  const doc = xmlReader(data, 'docx')('word/document.xml')
  const tables = [],
    body = []
  const children = Array.from(nodes(doc, 'body')[0]?.children || [])
  for (const [i, n] of children.entries()) {
    if (n.localName === 'p') {
      body.push(txt(n))
      blocks?.push({ source: 'Word 第 ' + body.length + ' 段', text: txt(n) })
    }
    if (n.localName === 'tbl') {
      const trs = nodes(n, 'tr')
      const rows = trs.map((r) => nodes(r, 'tc').map(txt))
      if (!rows.length) continue
      const source = 'Word 表 ' + ++tableNumber
      const before = []
      for (let j = i - 1; j >= 0 && children[j].localName === 'p' && before.length < 2; j--) {
        const value = txt(children[j]).trim()
        if (value) before.unshift(value)
      }
      const titleRx = /^(?:table|表格?)\s*([a-z]?\d+(?:[.-]\d+)*[a-z]?|[IVX]+)(?![a-z0-9])/i
      const cap = before.findLastIndex((x) => titleRx.test(x) && !/\d\s*[%％]|显示|所示|shows?\b/i.test(x))
      const caption = cap < 0 ? '' : before.slice(cap).join(' ').slice(0, 125)
      const ref = caption.match(titleRx)?.[1].toUpperCase()
      const next = children[i + 1]
      const note = next?.localName === 'p' ? txt(next) : ''
      const sd =
        /mean\s*[(（]?\s*±?\s*(?:sample\s+)?(?:standard deviations?|SD\b)|均值\s*[(（±]\s*±?\s*(?:样本)?标准差/i.test(
          note,
        )
      const panels = wordPanels(rows, trs[0])
      for (const { panel, grid } of panels || [{ grid: rows }]) {
        const suffix = panel ? ' · 方案 ' + panel : ''
        const title = (caption || source) + suffix
        const item = part(source + suffix + ' · ' + grid.length + ' 行', gridText(grid))
        Object.assign(item, {
          ref,
          title,
          panel,
          sd,
          legend: /^(?:注|notes?\b)/i.test(note.trim()) ? note.slice(0, 500) : '',
        })
        tables.push(item)
        blocks?.push({
          source: source + suffix,
          table: item.text,
          sd,
          panel,
          panelTitle: panel ? title : undefined,
        })
      }
    }
  }
  if (
    left &&
    !blocks &&
    tables.length > 1 &&
    tables.length <= 40 &&
    tables.every((t) => t.ref || t.panel) &&
    new Set(tables.map((t) => [t.ref, t.panel].join('/'))).size === tables.length
  ) {
    const bundle = tables.slice()
    const all = part(
      '自动匹配全部 Word 表（' + bundle.length + ' 个核对单元）',
      bundle.map((it) => it.title + '\n' + it.text).join('\n\n'),
    )
    all.bundle = bundle
    tables.unshift(all)
  }
  if (left) tables.push(...candidates(body, 'Word 段落'))
  if (body.join('').trim()) tables[left ? 'push' : 'unshift'](part('Word 正文', body.join('\n')))
  return tables
}
function excel(data) {
  const xml = xmlReader(data, 'xlsx'),
    shared = nodes(xml('xl/sharedStrings.xml'), 'si').map(txt)
  const styles = xml('xl/styles.xml'),
    percent = new Set(['9', '10'])
  for (const f of nodes(styles, 'numFmt'))
    if (f.getAttribute('formatCode')?.includes('%')) percent.add(f.getAttribute('numFmtId'))
  const pct = nodes(nodes(styles, 'cellXfs')[0], 'xf').map((f) => percent.has(f.getAttribute('numFmtId')))
  const rels = new Map(
    nodes(xml('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [
      r.getAttribute('Id'),
      r.getAttribute('Target'),
    ]),
  )
  const sheets = []
  for (const sheet of nodes(xml('xl/workbook.xml'), 'sheet')) {
    const path = rels.get(sheet.getAttribute('r:id'))
    if (!path) continue
    const doc = xml(path.startsWith('/') ? path.slice(1) : 'xl/' + path),
      rows = []
    for (const row of nodes(doc, 'row')) {
      const r = []
      for (const cell of nodes(row, 'c')) {
        const addr = cell.getAttribute('r') || ''
        const index = [...addr.replace(/\d/g, '')].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1
        if (index < 0 || index >= 100 || rows.length > 20000)
          throw Error('请截取 100 列、20,000 行以内的数据。')
        if (nodes(cell, 'f').length || cell.getAttribute('t') === 'e')
          throw Error('工作簿含公式或错误单元格，请先粘贴为值再导入。')
        const v = nodes(cell, 'v')[0]?.textContent || '',
          type = cell.getAttribute('t')
        r[index] =
          type === 's'
            ? shared[+v]
            : type === 'inlineStr'
              ? txt(cell)
              : v && pct[+cell.getAttribute('s')]
                ? fmt(Number(v) * 100) + '%'
                : v
      }
      if (r.some(Boolean)) rows.push(r)
    }
    if (rows.length) sheets.push(part(sheet.getAttribute('name'), gridText(rows)))
  }
  return sheets
}
function linesFromPage(items, groups) {
  const lines = []
  for (const t of items) {
    if (!t.str.trim()) continue
    const y = t.transform[5],
      x = t.transform[4]
    let line = lines.find((l) => Math.abs(l.y - y) < 2)
    if (!line) {
      line = { y, words: [] }
      lines.push(line)
    }
    line.words.push({ x, end: x + t.width, v: t.str.trim(), item: t })
  }
  if (groups) groups.push(...lines.sort((a, b) => b.y - a.y).map((l) => l.words.map((w) => w.item)))
  return lines
    .sort((a, b) => b.y - a.y)
    .map(
      (l) =>
        l.words
          .sort((a, b) => a.x - b.x)
          .reduce(
            (p, t) => {
              p.text += (p.text ? (t.x - p.end > 6 ? '\t' : t.x - p.end > 0.8 ? ' ' : '') : '') + t.v
              p.end = t.end
              return p
            },
            { text: '' },
          ).text,
    )
}
// PDF text can be sideways even when the page itself has no rotation flag.
// Normalize a predominantly sideways text layer before clustering its baselines.
function uprightPage(items, view) {
  const [x0, y0, x1, y1] = view
  const side = (t) =>
    Math.abs(t.transform[1]) > Math.abs(t.transform[0]) * 4 ? Math.sign(t.transform[1]) : 0
  const words = items.filter((t) => t.str.trim())
  const turn = [1, -1].find(
    (d) => words.length && words.filter((t) => side(t) === d).length > words.length * 0.7,
  )
  if (!turn) return { items, mid: (x0 + x1) / 2 }
  const rotated = words
    .filter((t) => side(t) === turn)
    .map((t) => {
      const [a, b, c, d, x, y] = t.transform
      return {
        ...t,
        transform: [
          turn * b,
          -turn * a,
          turn * d,
          -turn * c,
          turn > 0 ? y - y0 : y1 - y,
          turn > 0 ? x1 - x : x - x0,
        ],
      }
    })
  return { items: rotated, mid: (y1 - y0) / 2 }
}

// Two or more datasets may share a line, each with its own Task / model header.
// Use the header coordinates, not token offsets: a missing score must not shift the next dataset.
function taskPanels(lines, groups, label) {
  const out = []
  const sorted = (i) => [...groups[i]].sort((a, b) => a.transform[4] - b.transform[4])
  const task = /^(?:tasks?|任务)$/i,
    avg = /^(?:avg\.?|average|mean|平均值?|均值)$/i
  for (let i = 2; i < lines.length - 2; i++) {
    if (!task.test(lines[i].split('\t')[0])) continue
    const caption = lines[i - 2].replace(/\s+/g, ' ').trim()
    if (!/^(?:table|表)\s*[\dIVX]+/i.test(caption)) continue
    const datasets = lines[i - 1].split('\t').map((s) => s.trim())
    const headers = sorted(i),
      starts = headers.flatMap((t, j) => (task.test(t.str.trim()) ? [j] : []))
    if (
      headers.length > 200 ||
      starts[0] !== 0 ||
      starts.length < 2 ||
      starts.length !== datasets.length ||
      new Set(datasets).size !== datasets.length
    )
      continue
    const anchors = headers.map((t) => t.transform[4])
    const indexes = new Set(starts)
    const rows = []
    let end = i
    for (let j = i + 1; j < lines.length; j++) {
      const cells = Array(headers.length).fill('')
      let clean = true
      for (const w of sorted(j)) {
        const x = w.transform[4]
        const k = anchors.reduce(
          (best, v, k) => (Math.abs(x - v) < Math.abs(x - anchors[best]) ? k : best),
          0,
        )
        const gap = Math.min(
          anchors[k] - (anchors[k - 1] ?? -Infinity),
          (anchors[k + 1] ?? Infinity) - anchors[k],
        )
        const v = w.str.trim()
        if (Math.abs(x - anchors[k]) > gap * 0.48 || cells[k] || (!indexes.has(k) && !val(v))) {
          clean = false
          break
        }
        cells[k] = v
      }
      if (!clean || starts.some((a, k) => !cells[a] || !cells.slice(a + 1, starts[k + 1]).some(Boolean)))
        break
      rows.push(cells)
      end = j
      if (starts.every((k) => avg.test(cells[k]))) break
    }
    if (rows.length < 3 || !starts.every((k) => avg.test(rows.at(-1)[k]))) continue
    const pct = /[%％]/.test(caption) ? ' (%)' : ''
    const metric = /\baccuracy\b|准确率/i.test(caption) ? 'Accuracy' : 'Mean'
    const parts = []
    for (const [k, a] of starts.entries()) {
      const panel = datasets[k]
      const models = headers
        .slice(a + 1, starts[k + 1])
        .map((h, j) => ({ name: h.str.trim(), col: a + 1 + j }))
      const tasks = rows.slice(0, -1)
      const complete = models.filter((m) => tasks.every((r) => r[m.col]))
      const partial = models.filter((m) => !complete.includes(m)).map((m) => m.name)
      const suffix = partial.length ? '（不含 ' + partial.join('、') + '）' : ''
      const make = (title, grid, excluded = []) => {
        const panelTitle =
          caption.match(/^(?:table|表)\s*[\dIVX]+/i)[0] +
          ' · ' +
          panel +
          ' · ' +
          title +
          ' · ' +
          caption.replace(/^(?:table|表)\s*[\dIVX]+[.。]?\s*/i, '')
        parts.push({
          panel,
          panelTitle,
          excluded,
          originalGrid: parts.length ? '' : gridText([headers.map((h) => h.str.trim()), ...rows]),
          ...part(label + ' · ' + panelTitle, gridText(grid)),
        })
      }
      if (models.length && models.every((m) => rows.at(-1)[m.col]))
        make('Avg. 平均值', [['Model', metric + pct], ...models.map((m) => [m.name, rows.at(-1)[m.col]])])
      if (complete.length)
        make(
          '逐任务' + suffix,
          [
            ['Model', ...tasks.map((r) => r[a] + pct)],
            ...complete.map((m) => [m.name, ...tasks.map((r) => r[m.col])]),
          ],
          partial,
        )
    }
    if (parts.length) {
      out.push({ start: i - 2, end, parts })
      i = end
    }
  }
  return out
}

async function pdfParts(data, left, onPage) {
  const pdf = await import('./lib/pdf.min.mjs')
  pdf.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.mjs', document.baseURI).href
  const task = pdf.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: true })
  const tables = [],
    pages = []
  try {
    const doc = await task.promise
    if (doc.numPages > 100) throw Error('请截取需要核对的页面，最多 100 页。')
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n),
        label = '第 ' + n + ' 页'
      const { items: its, mid } = uprightPage(
        (await page.getTextContent()).items.filter((i) => i.str),
        page.view,
      )
      const groups = onPage || left ? [] : null
      const lines = linesFromPage(its, groups)
      if (!lines.length) continue
      if (onPage) {
        onPage(lines, label, groups, mid)
        pages.push(label)
        continue
      }
      if (left) {
        const panels = taskPanels(lines, groups, label)
        tables.push(
          ...panels.flatMap((g) => g.parts),
          ...candidates(lines, label, true).filter(
            (t) => !panels.some((g) => t.start <= g.end && g.start <= t.end),
          ),
        )
      }
      pages.push(part(label, lines.join(left ? '\n' : ' ')))
      if (!left && lines.filter((s) => s.includes('\t')).length > 6) {
        for (const side of [true, false]) {
          const half = linesFromPage(its.filter((i) => i.transform[4] < mid === side))
          if (half.length) pages.push(part(label + (side ? '左栏' : '右栏'), half.join(' ')))
        }
      }
    }
    if (!pages.length) throw Error('没有可读的 PDF 文字层。请将图表页截图后作为图片上传。')
    if (onPage) return
    if (!left && pages.length > 1)
      pages.unshift(
        part(
          '全文 · 可删去无关段落',
          pages
            .filter((p) => p.label.endsWith('页'))
            .map((p) => p.text)
            .join('\n'),
        ),
      )
    return [...tables, ...pages]
  } finally {
    await task.destroy()
  }
}
function groupWords(words) {
  const lines = []
  for (const w of words.sort((a, b) => a.y - b.y)) {
    let l = lines.find((r) => Math.abs(r.y - w.y) < Math.max(6, w.h * 0.55))
    if (!l) {
      l = { y: w.y, items: [] }
      lines.push(l)
    }
    l.items.push(w)
  }
  return lines.map((l) => l.items.sort((a, b) => a.x - b.x))
}
// A simple vertical chart needs an explicit printed value above each category.
// Pixel height alone is never converted into a result.
function chartTable(lines) {
  const key = Object.keys(aliases).find((k) => lines.some((l) => l.some((w) => metricName(w.text) === k)))
  for (const cats of [...lines].reverse()) {
    if (cats.length < 2 || cats.some((w) => val(w.text))) continue
    const pairs = cats.map((w, i) => {
      const gap = Math.min(cats[i + 1]?.x - w.x || Infinity, w.x - cats[i - 1]?.x || Infinity)
      const hits = lines.flat().filter((p) => p.y < w.y && Math.abs(p.x - w.x) < gap * 0.32 && val(p.text))
      return hits.length === 1 ? [w.text, hits[0].text] : null
    })
    if (pairs.every(Boolean))
      return part('柱图标值 · 请确认标签与指标', gridText([['对象', key || '数值'], ...pairs]))
  }
}
async function imageParts(file, left) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(2, 2600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width * scale
  canvas.height = bitmap.height * scale
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const files = await Promise.all(
    [
      './lib/ocr/tesseract-core-lstm.wasm.js',
      './lib/ocr/worker.min.js',
      './lib/ocr/eng.traineddata.gz',
      './lib/ocr/chi_sim.traineddata.gz',
    ].map(async (path) => {
      const r = await fetch(path)
      if (!r.ok) throw Error('无法加载本地 OCR，请刷新或提供数值表。')
      return r.arrayBuffer()
    }),
  )
  // In 6.0.1 loadLanguage accepts {code,data}, but initialize expects language codes.
  const adapter = `self.addEventListener('message',({data})=>{
    if(data.action==='initialize')data.payload.langs=data.payload.langs.map(l=>l.code)
  });`
  const url = URL.createObjectURL(new Blob([adapter, files[0], '\n;', files[1]], { type: 'text/javascript' }))
  let worker
  try {
    const langs = ['eng', 'chi_sim'].map((code, i) => ({ code, data: new Uint8Array(files[i + 2]) }))
    worker = await Tesseract.createWorker(langs, 1, {
      workerPath: url,
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: () => {},
    })
    const out = []
    for (const psm of left ? ['6', '11'] : ['6']) {
      const { data } = await worker.recognize(
        canvas,
        { tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' },
        { blocks: true, text: true },
      )
      const words = (data.blocks || [])
        .flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))
        .map((w) => {
          const { x0, y0, x1, y1 } = w.bbox
          return { text: w.text.trim(), x: (x0 + x1) / 2, y: (y0 + y1) / 2, h: y1 - y0 }
        })
        .filter((w) => w.text)
      const lines = groupWords(words)
      if (left) {
        const chart = chartTable(lines)
        if (chart) out.push(chart)
        const plain = lines.map((l) =>
          l.reduce((s, w, i) => {
            const prev = l[i - 1]
            const joined =
              prev &&
              /[\u4e00-\u9fff]$/.test(prev.text) &&
              /^[\u4e00-\u9fff]/.test(w.text) &&
              w.x - prev.x < 2 * Math.max(w.h, prev.h)
            return s + (i && !joined ? ' ' : '') + w.text
          }, ''),
        )
        out.push(...candidates(plain, '图片识别'))
      }
      if (data.text.trim())
        out.push(part('OCR 原文 · ' + (psm === '6' ? '整块' : '分散文字'), data.text.trim()))
    }
    out.sort((a, b) => Number(a.label.startsWith('OCR')) - Number(b.label.startsWith('OCR')))
    return out.filter((p, i) => out.findIndex((o) => o.text === p.text) === i)
  } finally {
    await worker?.terminate()
    URL.revokeObjectURL(url)
  }
}
const isImage = (name) => /\.(png|jpe?g|webp|bmp)$/i.test(name)
async function readFile(file, left) {
  if (file.size > 10 * 1024 * 1024) throw Error('单个文件请控制在 10 MB 内。')
  if (isImage(file.name)) return imageParts(file, left)
  const data = new Uint8Array(await file.arrayBuffer())
  const ext = file.name.toLowerCase().split('.').pop()
  if (ext === 'pdf') return pdfParts(data, left)
  if (ext === 'docx') return word(data, left)
  if (ext === 'xlsx') return excel(data)
  if (!['md', 'markdown', 'csv', 'tsv', 'txt'].includes(ext))
    throw Error('请使用界面列出的格式。旧版 Office 文件请另存为 DOCX 或 XLSX。')
  let s
  try {
    s = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    s = new TextDecoder('gb18030').decode(data)
  }
  const parts = [part('文件内容', s.trim())]
  if (left && ['md', 'markdown', 'txt'].includes(ext)) {
    const found = candidates(s.split(/\r?\n/), '表格')
    if (found.length && found[0].text.split('\n').length < s.trim().split(/\r?\n/).length)
      parts.unshift(...found)
  }
  return parts
}
