'use strict'
const $ = (id) => document.getElementById(id)
const iconPaths = {
  help: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3v.1',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2m1 0V7a5 5 0 0 1 10 0v3m-5 4v3',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  save: 'M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5',
}
const names = { diff: '不一致', review: '待确认', ok: '一致', note: '解释性陈述' }
const tableModes = ['表格 / 自动识别', '按首列分组求均值', '按列求均值']
function el(tag, content, cls) {
  const e = document.createElement(tag)
  e.textContent = content
  if (cls) e.className = cls
  return e
}
let report = null
let revision = 0,
  running = false
const included = new Set()
function invalidate(preserve = false) {
  if (preserve !== true) included.clear()
  $('skipped').open = false
  revision++
  report = null
  $('paperStats').hidden = true
  $('results').hidden = true
  $('figureSummary').hidden = true
  $('progress').hidden = true
  $('error').textContent = ''
}
function card(left) {
  const root = $('card').content.firstElementChild.cloneNode(true)
  $('inputs').append(root)
  const q = (s) => root.querySelector(s)
  const text = q('textarea'),
    file = q('input'),
    msg = q('.msg'),
    parts = q('.parts'),
    img = q('img'),
    drop = q('.drop')
  const id = left ? 'data' : 'analysis'
  text.id = id
  file.id = id + 'File'
  file.setAttribute('aria-label', left ? '上传实验结果' : '上传分析文字')
  q('.paste').htmlFor = id
  q('.step').textContent = left ? '01' : '02'
  q('h2').textContent = left ? '实验结果' : '分析文字'
  q('strong').textContent = left ? '选择图表或数据' : '选择结论文件'
  q('.paste').textContent = left ? '数据内容' : '待核对的结论'
  text.placeholder = left
    ? '在这里粘贴表格或原始数据，例如\n\n模型,Recall,F1\nA,0.8381,0.8821\nB,0.9951,0.4774'
    : '在这里粘贴一段或多句分析，例如\n\nA 的召回率为 83.0%，F1 为 88.2%。\nA 的召回率最高。'
  if (left) {
    q('.options').innerHTML =
      '<label>数据类型<select id="mode"></select></label><label>分类指标单位<select id="scale"><option value="auto">自动判断</option><option value="ratio">比例 0–1</option><option value="percent">百分制 0–100</option></select></label>'
    tableModes.forEach((v, i) => $('mode').add(new Option(v, ['auto', 'group', 'mean'][i])))
    q('.options').after(el('p', '', 'hint'))
    const confirm = el('label', '', 'hint')
    confirm.id = 'sdLabel'
    confirm.hidden = true
    confirm.innerHTML = '<input type="checkbox" id="sd"> 表注说明括号或 ± 后的数值为标准差'
    q('.hint').after(confirm)
  } else {
    q('.options').innerHTML = '<label>原句省略主语时<select id="target"></select></label>'
    q('.options').after(el('p', '写明对象时优先使用句中名称。不同对象的结论请分句。', 'hint'))
  }
  let attachment = null,
    direct = false,
    ticket = 0,
    options = [],
    name = '',
    busy = false
  function update() {
    invalidate()
    q('.lines').textContent = text.value.trim() ? text.value.trim().split('\n').length + ' 行' : '可直接粘贴'
    q('.remove').hidden = !text.value && !name
    if (left) refresh()
  }
  const fill = () => {
    text.value = options[parts.selectedIndex]?.text || ''
    text.readOnly = Boolean(options[parts.selectedIndex]?.bundle)
    if (left && (text.readOnly || options[parts.selectedIndex]?.title))
      msg.textContent =
        name + (text.readOnly ? ' · 已选择全部表格，切换到单表可编辑。' : ' · 可直接编辑提取内容。')
    if (left) $('sd').checked = Boolean(options[parts.selectedIndex]?.sd)
    update()
  }
  function reset() {
    ticket++
    attachment = null
    direct = false
    root.classList.remove('pdf-pending')
    options = []
    busy = false
    name = ''
    parts.replaceChildren()
    parts.hidden = true
    msg.textContent = ''
    if (img.src) URL.revokeObjectURL(img.src)
    img.removeAttribute('src')
    img.hidden = true
    file.value = ''
    text.value = ''
    text.readOnly = false
    if (left) {
      $('mode').selectedIndex = 0
      $('scale').selectedIndex = 0
      $('sd').checked = false
    } else $('target').selectedIndex = 0
    update()
  }
  async function load(f) {
    if (!f) return
    reset()
    const mine = ticket,
      photo = isImage(f.name)
    name = f.name
    if (!f.size || f.size > 10485760) {
      msg.textContent = '请提供 10 MB 以内的非空文件。'
      return
    }
    if (photo) attachment = f
    busy = true
    update()
    msg.textContent = name + ' · ' + (photo ? '正在本机识别图片…' : '正在提取…')
    if (photo && f.size <= 10 * 1024 * 1024) {
      img.src = URL.createObjectURL(f)
      img.hidden = false
    }
    try {
      const items = await readFile(f, left)
      if (mine !== ticket) return
      options = items.filter((x) => x.text.trim())
      if (!options.length) throw Error('没有提取到可用文字，请粘贴数据或换用清晰截图。')
      options.forEach((x, i) => parts.add(new Option(x.label, i)))
      parts.hidden = options.length === 1
      msg.textContent =
        name + (photo ? ' · 请核对 OCR 行列和小数点。无标值图请录入关键点。' : ' · 可直接编辑提取内容。')
      fill()
    } catch (e) {
      if (mine === ticket)
        msg.textContent =
          name +
          ' · ' +
          (String(e.message || '').match(/[\u4e00-\u9fff]/)
            ? e.message.slice(0, 140)
            : '读取失败，请另存或直接粘贴。')
    } finally {
      if (mine === ticket) {
        busy = false
        file.value = ''
      }
    }
  }
  text.oninput = () => {
    if (attachment) {
      attachment = null
      name = '已编辑的本地文字'
      msg.textContent = '已改用编辑内容。'
    }
    if (left) $('sd').checked = false
    if (busy) {
      ticket++
      busy = false
      msg.textContent = '已改用手动输入。'
    }
    update()
  }
  text.onpaste = (e) => {
    const f = e.clipboardData.files[0]
    if (f && isImage(f.name)) {
      e.preventDefault()
      load(f)
    }
  }
  parts.onchange = fill
  file.onchange = () => load(file.files[0])
  drop.ondragover = (e) => {
    e.preventDefault()
    drop.classList.add('over')
  }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (e) => {
    e.preventDefault()
    drop.classList.remove('over')
    load(e.dataTransfer.files[0])
  }
  q('.remove').onclick = reset
  return {
    root,
    text,
    update,
    reset,
    localPicture: () => !direct && attachment && isImage(attachment.name),
    attachment: () => (direct ? attachment : null),
    entry: () => options[parts.selectedIndex],
    busy: () => busy,
    source: () => [name || '粘贴内容', parts.selectedOptions[0]?.text].filter(Boolean).join(' · '),
  }
}
const left = card(true),
  right = card(false)
document.querySelectorAll('i[data-icon]').forEach((i) => {
  i.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="' +
    iconPaths[i.dataset.icon] +
    '"/></svg>'
})
function parsed() {
  try {
    return evidence(left.text.value, $('mode').value, $('scale').value, $('sd').checked)
  } catch (e) {
    if (left.localPicture() && left.text.value.trim())
      throw Error('该图片未识别到可用的数值表或清晰标值，未核对。请核实 OCR，或补充原始数据。')
    throw e
  }
}
function refresh() {
  const target = $('target'),
    last = target.selectedOptions[0]?.text
  const hint = left.root.querySelector('.hint')
  target.replaceChildren(new Option('保留为待确认', -1))
  $('sdLabel').hidden = true
  const bundle = left.entry()?.bundle
  left.root.querySelector('.options').hidden = Boolean(bundle)
  target.disabled = Boolean(bundle)
  if (bundle) {
    hint.textContent = '按表号和方案匹配 ' + bundle.length + ' 个核对单元，自动识别单位。'
    return
  }
  try {
    const t = parsed()
    $('sdLabel').hidden = !t.annotated
    t.labels.forEach((name, i) => target.add(new Option(name, i, false, name === last)))
    if (t.labels.length === 1) target.selectedIndex = 1
    const ratios = t.cols.filter((c) => c.ratio).map((c) => c.name)
    hint.textContent =
      t.note +
      ' ' +
      t.labels.length +
      ' 个对象 · ' +
      t.cols.length +
      ' 项指标' +
      (ratios.length ? '，' + ratios.join('、') + ' 按比例换算。' : '。')
  } catch (e) {
    hint.textContent = left.text.value.trim()
      ? e.message
      : '首列为对象，其他列为指标。支持逗号、制表符或空格分隔。'
  }
}
$('sd').onchange =
  $('mode').onchange =
  $('scale').onchange =
    () => {
      invalidate()
      refresh()
    }
$('target').onchange = invalidate
$('guide').onclick = () => $('help').showModal()
$('clear').onclick = () => {
  left.reset()
  right.reset()
}
$('sample').onclick = () => {
  left.reset()
  right.reset()
  left.text.value =
    '模型,Precision,Recall,F1\nCS-RF,0.9310,0.8381,0.8821\nRF,0.9788,0.7851,0.8713\nXGBoost,0.3141,0.9951,0.4774'
  right.text.value =
    'CS-RF 的召回率为 83.0%，F1 为 88.2%。\nCS-RF 的召回率最高。\nCS-RF 的 F1 比 RF 提升 1.08 个百分点。\nCS-RF 的表现显著优于 RF。'
  left.update()
  right.update()
}
function skippedList() {
  const entries = report.skipped || [],
    box = $('skipped')
  box.hidden = !entries.length
  box.querySelector('summary').textContent = '无需核对 · ' + entries.length + ' 句，展开查看原因或恢复'
  const list = box.querySelector('div')
  list.replaceChildren()
  for (const entry of entries) {
    const line = el('p', ''),
      restore = el('button', '仍要核对')
    restore.onclick = () => {
      included.add(entry.index)
      $('compare').click()
    }
    line.append(el('span', entry.reason + ' · ' + entry.original), restore)
    list.append(line)
  }
}
function showItems(filter = 'all') {
  if (filter === 'all') skippedList()
  const rows = report.rows
  $('filter').replaceChildren()
  for (const key of ['all', ...Object.keys(names)]) {
    const count = rows.filter((r) => key === 'all' || r.status === key).length
    const button = el('button', (names[key] || '全部') + ' ' + count, key)
    button.disabled = !count
    button.setAttribute('aria-pressed', key === filter)
    button.onclick = () => showItems(key)
    $('filter').append(button)
  }
  $('items').replaceChildren()
  if (!rows.length && report.skipped?.length)
    $('items').append(el('p', '未发现需要核对的实验结论。可展开上方列表，选择仍需核对的原句。', 'hint'))
  for (const row of rows) {
    if (filter !== 'all' && filter !== row.status) continue
    const item = el('article', '', row.status)
    const main = el('div', '')
    if (row.location) main.append(el('p', row.location, 'origin'))
    main.append(el('b', row.subject), el('p', row.original, 'quote'))
    if (row.context && !row.item) main.append(el('p', '定位上文 · ' + row.context, 'hint'))
    if (row.visual) main.append(el('p', row.visual, 'origin'))
    if (row.statement) main.append(el('p', '提取声明 · ' + row.statement, 'normalized'))
    main.append(el('p', (row.status === 'review' ? '待确认原因 · ' : '') + row.detail))
    item.append(el('span', names[row.status], 'badge'), main)
    $('items').append(item)
  }
}
$('compare').onclick = async () => {
  if (running) return
  invalidate(true)
  const job = revision
  try {
    if (left.busy() || right.busy()) throw Error('文档仍在提取，请稍候。')
    const entry = left.entry()
    const bundle = entry?.bundle
    const tables = bundle
      ? bundle.map((it, i) => {
          try {
            return {
              id: 'T' + (i + 1),
              title: it.title,
              t: evidence(it.text, 'auto', 'auto', it.sd),
              panel: it.panel,
              ref: it.ref,
              raw: it.text,
              legend: it.legend,
            }
          } catch (e) {
            throw Error(it.title + ' · ' + e.message + ' 请从下拉框选择单表核对。')
          }
        })
      : [{ t: parsed(), ref: entry?.ref, panel: entry?.panel, title: entry?.title }]
    const t = tables[0].t
    const selected = Number($('target').value)
    let rows,
      skipped = [],
      chapters = [],
      gaps = [],
      method = ''
    {
      const checked = localReview.read(tables, right.text.value, selected, included)
      rows = checked.rows
      skipped = checked.skipped
    }
    const order = Object.keys(names)
    rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    const grid = bundle
      ? ''
      : gridText([
          ['对象', ...t.cols.map((c) => c.name)],
          ...t.labels.map((name, i) => [
            name,
            ...t.cols.map(
              (c) =>
                display(c, c.nums[i]) +
                (c.spreads[i] === null ? '' : ' (' + display(c, c.spreads[i]) + ')') +
                (c.stars[i] || ''),
            ),
          ]),
        ])
    report = {
      rows,
      skipped,
      chapters,
      gaps,
      note: bundle ? tables.map((tab) => tab.title + ' ' + tab.t.note).join(' · ') : t.note,
      method,
      sources: [left.source(), right.source()],
      tables: bundle ? tables : [{ raw: grid }],
    }
    $('results').hidden = false
    $('proof').open = !bundle && Boolean(t.note)
    const preview = el('table', '')
    for (const [i, line] of grid.split('\n').entries()) {
      const tr = el('tr', '')
      for (const cell of line.split('\t')) tr.append(el(i ? 'td' : 'th', cell))
      preview.append(tr)
    }
    if (bundle)
      $('grid').replaceChildren(
        el('pre', tables.map((tab) => [tab.title, tab.t.note, tab.raw].join('\n')).join('\n\n')),
      )
    else $('grid').replaceChildren(el('p', t.note), preview)
    showItems()
    $('results').focus({ preventScroll: true })
    $('results').scrollIntoView({ block: 'start', behavior: 'smooth' })
  } catch (e) {
    if (job === revision) {
      $('progress').hidden = true
      $('error').textContent = e.message
    }
  } finally {
    running = false
    $('compare').disabled = false
  }
}
$('download').onclick = () => {
  if (!report) return
  const a = el('a', '')
  a.href = URL.createObjectURL(wordReport(report))
  a.download = 'ResultCheck-核对报告.docx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
left.update()
right.update()

$('sample').click()
