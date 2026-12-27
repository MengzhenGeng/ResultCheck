// Only compare values anchored to an actual row and header.
'use strict'
const aliases = {
  Accuracy: ['accuracy', 'acc', '准确率', '正确率', '准确度'],
  Recall: ['recall', '召回率', '查全率'],
  Precision: ['precision', 'prec.', '精确率', '查准率', '精准率'],
  F1: ['f1-score', 'f1 score', 'f1分数', 'f1值', 'f1'],
  'ROC-AUC': ['roc-auc', 'roc auc', 'roc_auc', 'rocauc'],
  'PR-AUC': ['pr-auc', 'pr auc', 'pr_auc', 'prauc'],
  AUC: ['auc'],
  FP: ['fp', '假阳性数'],
  FN: ['fn', '假阴性数'],
  RMSE: ['rmse', '均方根误差'],
  MSE: ['mse', '均方误差'],
  MAE: ['mae', '平均绝对误差'],
  Loss: ['loss', '损失值', '损失'],
  'R²': ['r²', 'r2', 'r^2', '决定系数'],
  Mean: ['mean', 'average', '均值', '平均值', '平均数', '平均分'],
}
const rates = ['Accuracy', 'Recall', 'Precision', 'F1', 'AUC', 'ROC-AUC', 'PR-AUC']
const escRx = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
const token = (s) =>
  (/^[a-z0-9]/i.test(s) ? '(?<![a-zA-Z0-9_])' : '') +
  escRx(s) +
  (/[a-z0-9]$/i.test(s) ? '(?![a-zA-Z0-9_])' : '')
const clean = (s) =>
  s
    .trim()
    .replace(/[％]/g, '%')
    .replace(/[−–‑‐]/g, '-')
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .replace(/__/g, '')
const norm = (s) => s.toLowerCase().trim()
const numSrc = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?'
// Keep uncertainty and annotation distinct. A parenthesis alone does not establish SD.
const literal = new RegExp(
  '^(' +
    numSrc +
    ')\\s*(%)?(?:\\s*(?:\\(\\s*(?:±\\s*)?(' +
    numSrc +
    ')\\s*(%?)\\s*\\)|±\\s*(' +
    numSrc +
    ')\\s*(%?)))?\\s*(%?)\\s*(\\*{0,3})$',
)
function val(s) {
  const m = clean(s)
    .replaceAll('（', '(')
    .replaceAll('）', ')')
    .replace(/[＊∗]/g, '*')
    .replace('+/-', '±')
    .match(literal)
  if (!m) return null
  const spread = m[3] ?? m[5]
  if (spread !== undefined && (!Number.isFinite(+spread) || +spread < 0)) return null
  return { value: m[1], pct: m[2] || m[7], spread, spreadPct: m[4] || m[6], stars: m[8] }
}
const fmt = (n) => Number(n.toPrecision(10)).toString()
const avg = (a) => a.reduce((s, n) => s + n, 0) / a.length
function metricName(h) {
  const name = clean(h)
    .replace(/\s*[↑↓]\s*/g, '')
    .replace(/\s*[(（[]?%[)）\]]?$/, '')
    .trim()
  return Object.keys(aliases).find((k) => aliases[k].includes(norm(name))) || name
}
function fields(s, sep) {
  if (!sep) return s.trim().split(/\s+/)
  const a = []
  let item = '',
    quote = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '"') {
      if (quote && s[i + 1] === '"') {
        item += '"'
        i++
      } else quote = !quote
    } else if (!quote && c === sep) {
      a.push(clean(item))
      item = ''
    } else item += c
  }
  if (quote) throw Error('请检查引号，暂不支持单元格内换行。')
  a.push(clean(item))
  if (sep === '|') {
    if (!a[0]) a.shift()
    if (!a.at(-1)) a.pop()
  }
  return a
}
// Also accept plain measurements like "A: Recall=0.83, F1=0.88".
function measurements(lines) {
  const keys = Object.values(aliases)
    .flat()
    .sort((a, b) => b.length - a.length)
    .map(escRx)
  const field = new RegExp(
    '^(' + keys.join('|') + ')\\s*(?:为|是|达到|[:：=]|\\s)\\s*(' + numSrc + '\\s*%?)$',
    'i',
  )
  const rows = []
  for (const line of lines) {
    const parts = clean(line)
      .replace(/[。;；]$/, '')
      .split(/\s*[,，;；]\s*/)
    const prefix = parts[0].match(/^(.{1,50}?)(?:[:：]|\s*的\s*|\s+)\s*(.+)$/)
    let label = '结果'
    if (!field.test(parts[0]) && prefix) {
      label = prefix[1].trim()
      parts[0] = prefix[2]
    }
    const matches = parts.map((p) => p.match(field))
    if (!matches.every(Boolean)) return null
    const names = matches.map((m) => metricName(m[1]))
    if (!rows.length) rows.push(['对象', ...names])
    if (names.join() !== rows[0].slice(1).join()) return null
    rows.push([label, ...matches.map((m) => m[2])])
  }
  return rows
}
function matrix(text) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((s) => s.trim() && !/^[|:\s-]+$/.test(s))
  if (lines.length && lines.length < 501) {
    const parsed = measurements(lines)
    if (parsed) return parsed
  }
  if (lines.length < 2) throw Error('请提供表头和至少一行数据，例如「模型,准确率」和「A,92%」。')
  if (lines.length > 20001) throw Error('最多支持 20,000 行，请截取相关数据。')
  const sep = ['\t', '|', ',', '，', ';'].find((c) => lines[0].includes(c))
  const rows = lines.map((s) => fields(s, sep))
  if (!sep)
    for (const r of rows.slice(1)) {
      if (r.length > rows[0].length && !r.slice(1, 1 + r.length - rows[0].length).some(val))
        r.splice(0, 1 + r.length - rows[0].length, r.slice(0, 1 + r.length - rows[0].length).join(' '))
    }
  const bad = rows.findIndex((r) => r.length !== rows[0].length)
  if (bad >= 0) throw Error('第 ' + (bad + 1) + ' 行与表头列数不同，请修正提取内容。')
  return rows
}
function binary(headers, rows) {
  const col = (rx) => headers.findIndex((s) => rx.test(s))
  const y = col(/^(y_true|actual|真值|真实标签|真实值|label)$/i)
  const p = col(/^(y_pred|predicted|pred|prediction|预测标签|预测值)$/i)
  if (y < 0 || p < 0) return null
  if (rows.some((r) => ![r[y], r[p]].every((s) => /^[01]$/.test(s))))
    throw Error('逐样本标签只支持 0 和 1，1 为正类。')
  const tp = rows.filter((r) => r[y] === '1' && r[p] === '1').length
  const positive = (i) => rows.filter((r) => r[i] === '1').length
  const counts = [rows.length, positive(p), positive(y), positive(p) + positive(y)]
  const nums = [rows.filter((r) => r[y] === r[p]).length, tp, tp, 2 * tp]
  const names = ['Accuracy', 'Precision', 'Recall', 'F1']
  return [
    ['模型', ...names.filter((_, i) => counts[i])],
    ['预测结果', ...nums.flatMap((n, i) => (counts[i] ? [String(n / counts[i])] : []))],
  ]
}
function evidence(text, mode = 'auto', scale = 'auto', sdConfirmed = false) {
  let [head, ...rows] = matrix(text),
    note = ''
  const n = rows.length
  const binaryTable = mode === 'auto' ? binary(head, rows) : null
  if (binaryTable) {
    ;[head, ...rows] = binaryTable
    note = n + ' 条预测，正类为 1。分母为 0 的指标不参与核对。'
    scale = 'ratio'
  } else if (mode === 'mean' || head.length === 1) {
    if (head.every(val)) {
      rows.unshift(head)
      head = head.map((_, i) => (head.length === 1 ? '均值' : '数值' + (i + 1)))
    }
    if (rows.some((r) => !r.every(val)))
      throw Error('按列求均值需要每一列都是数值。分组数据请使用「按首列分组」。')
    rows = rows.map((r) => ['总体', ...r])
    head = ['组别', ...head]
    mode = 'group'
  }
  if (head.length < 2 || head.length > 100 || head.some((h) => !h) || rows.some((r) => !r[0]))
    throw Error('请补全表头及首列，每张表最多 100 列。')
  const cols = []
  for (let i = 1; i < head.length; i++) {
    const values = rows.map((r) => val(r[i]))
    if (!values.every(Boolean)) {
      if (values.some(Boolean)) throw Error('「' + head[i] + '」有缺失或非数字，请补全或移除该列。')
      continue
    }
    const physical = head[i].match(
      /^(.+?)\s*[(（\[]\s*(ms|s|min|h|kg|g|mg|cm|mm|m|ml|°C|℃|MPa|Pa|kPa|μm|nm|mmol\/L|mg\/L|秒|分钟|小时|毫秒|克|千克|米|毫升)\s*[)）\]]$/,
    )
    const name = metricName(physical ? physical[1] : head[i])
    if (!name || name.length > 100 || cols.some((c) => norm(name) === norm(c.name)))
      throw Error('指标名为空、过长或重复，请区分同名列。')
    const isRate = rates.includes(name)
    const percent = isRate || clean(head[i]).includes('%') || values.some((x) => x.pct)
    const bare = values.filter((x) => !x.pct).map((x) => +x.value)
    const ratio =
      isRate &&
      !clean(head[i]).includes('%') &&
      (scale === 'ratio' || (scale === 'auto' && bare.every((v) => v >= 0 && v <= 1)))
    const nums = values.map((x) => +x.value * (ratio && !x.pct ? 100 : 1))
    if (nums.some((x) => !Number.isFinite(x) || (isRate && (x < 0 || x > 100))))
      throw Error(name + ' 超出范围，请检查单位。')
    const spreads = values.map((x) =>
      x.spread === undefined ? null : Number(x.spread) * (ratio && !x.pct && !x.spreadPct ? 100 : 1),
    )
    const stars = values.map((x) => x.stars)
    cols.push({
      name,
      percent,
      isRate,
      ratio,
      nums,
      spreads,
      stars,
      head: head[i],
      unit: physical?.[2] || '',
    })
  }
  if (!cols.length) throw Error('没有找到可用的数值列。请检查表格和小数点，单位可写在表头。')
  const groups = new Map()
  rows.forEach(([label], i) => {
    const k = norm(label)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(i)
  })
  if (groups.size > 500) throw Error('最多核对 500 个对象，重复观测可按组取均值。')
  if ([...groups.keys()].some((k) => k.length > 150)) throw Error('首列名称过长，请检查分隔符。')
  if (groups.size < rows.length && mode !== 'group')
    throw Error('首列存在重复对象。若为重复观测，请选「按首列分组」求均值，否则请补全实验条件。')
  if (mode === 'group') note = rows.length + ' 条原始观测，按首列计算各指标的算术均值。'
  const labels = [...groups.values()].map((ids) => rows[ids[0]][0])
  for (const c of cols) {
    c.nums = [...groups.values()].map((ids) => avg(ids.map((id) => c.nums[id])))
    for (const key of ['spreads', 'stars']) {
      c[key] = [...groups.values()].map((ids) => (ids.length === 1 ? c[key][ids[0]] : null))
    }
    if (c.nums.some((x) => !Number.isFinite(x))) throw Error('数值超出计算范围。')
  }
  const annotated = cols.some((c) => c.spreads.some((x) => x !== null))
  if (annotated)
    note += sdConfirmed
      ? '括号或 ± 后为标准差，排名和差值按均值核对。'
      : '按中心值核对。括号或 ± 后的数值含义请核实表注。'
  if (cols.some((c) => c.stars.some(Boolean))) note += '星号保留为表注标记。'
  return { labels, cols, note, annotated, sdConfirmed }
}
function mentions(s, names) {
  const found = []
  for (const [i, words] of names.entries())
    for (const w of words) {
      const re = new RegExp(token(w), /^[A-Z]$/.test(w) ? 'g' : 'ig')
      for (const m of s.matchAll(re)) found.push({ i, start: m.index, end: m.index + m[0].length })
    }
  let end = -1
  return found
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((x) => {
      if (x.start < end) return false
      end = x.end
      return true
    })
}
const display = (c, n) => fmt(n) + (c.percent ? '%' : c.unit)
function closeAtPrecision(value, string) {
  const [mantissa, exp = '0'] = string.toLowerCase().split('e')
  const decimals = (mantissa.split('.')[1] || '').length - Number(exp)
  const factor = 10 ** Math.min(decimals, 10)
  const rounded = (Math.sign(value) * Math.round(Math.abs(value) * factor + 1e-9)) / factor
  return Math.abs(rounded - Number(string)) < 1e-10
}
const ranking = /最高|最低|排名第一|最佳|最优|最好|(?:\b(?:best|highest|lowest)\b)/i
const comparative =
  /高于|低于|优于|超过|大于|小于|比.+(?:高|低)|higher than|lower than|outperforms?|better than/i
const gain =
  /提升|提高|增加|下降|降低|减少|上升|improv\w*|increas\w*|decreas\w*|outperform\w*|(?:高|低)(?:了)?\s*\d/i
const numClaim = new RegExp(
  '^(?:\\s*(?:的|均值|平均值|平均|得分|分数|指标|约|为|达到|达到了|达到约|达|是|等于|:|：|=|of\\b|is\\b|was\\b|score\\b|reached\\b|mean\\b|at\\b))*\\s*(' +
    numSrc +
    ')\\s*(%|个百分点|percentage points?)?',
  'i',
)
const uncertain =
  /不是|并非|未能|没有|未达到|不(?:是|高|低|超过|如|及|优|一定)|未(?:超过|提高|提升|下降|显著)|至少|至多|不到|接近|显著|置信区间|区间|范围|≥|≤|[<>]|not\b|at least|at most|significan|confidence interval|respectively/i
// Pair only explicitly named metrics, in document order. Repeated baselines are intentional.
const spreadWord = /标准差|standard deviation|\bSD\b/i
const numberList = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)\s*%?(?:\s*[、,，和及与]\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*%?)*)/
function listedClaims(s, t, selected, original) {
  const review = (detail) => ({ status: 'review', subject: '需核实原句', detail, original })
  const split = s.match(
    /分别\s*(?:达到(?:了)?|是|为|等于|达|约为)|(?:标准差|standard deviation|\bSD\b)\s*(?:为|是|was|is|[:：=])/i,
  )
  if (!split) return [review('请按指标分别写出数值，并注明标准差或均值。')]
  const prefix = s.slice(0, split.index + split[0].length)
  const sd = spreadWord.test(prefix)
  const targets = mentions(
    prefix,
    t.labels.map((x) => [x]),
  )
  const ids = [...new Set(targets.map((r) => r.i))]
  const id = ids[0] ?? selected
  if (ids.length > 1 || id < 0) return [review('请在数值前注明一个模型，或从「原句省略主语时」选择对象。')]
  const metrics = mentions(
    prefix,
    t.cols.map((c) => [...(aliases[c.name] || [c.name]), c.head]),
  )
  const cols = metrics.map((m) => t.cols[m.i])
  const rest = s.slice(prefix.length)
  const scoreList = rest.match(numberList)
  const scores = scoreList?.[1].split(/[、,，和及与]/).map((x) => x.trim()) || []
  if (!cols.length || cols.length !== scores.length || new Set(cols).size !== cols.length)
    return [
      review(
        '找到 ' +
          cols.length +
          ' 个指标和 ' +
          scores.length +
          ' 个数值，无法逐项对应。请核实名称、数量与顺序。',
      ),
    ]
  const tail = rest.slice(scoreList[0].length).trim()
  const label = t.labels[id]
  const rows = cols.map((c, i) => {
    const subject = label + ' · ' + c.name + (sd ? ' 标准差' : '')
    const score = scores[i]
    if (!sd) {
      const result = checkClause(c.name + ' 为 ' + score, t, id, original, true)
      return result[0]
    }
    if (!t.sdConfirmed || c.spreads[id] === null)
      return { ...review('请核对表注并确认标准差的含义，缺少标准差时无法核对。'), subject }
    const n = c.spreads[id]
    const raw = score.replace(/\s*%$/, '')
    if (score.endsWith('%') && !c.percent) return { ...review('请核实标准差的单位。'), subject }
    const expected = c.ratio && !score.endsWith('%') ? n / 100 : n
    return {
      original,
      subject,
      status: closeAtPrecision(expected, raw) ? 'ok' : 'diff',
      detail: '原文 ' + score + '，表中标准差 ' + display(c, n) + '。',
    }
  })
  if (ranking.test(prefix)) {
    if (/最高|最优|最佳|排名第一/.test(prefix) && !sd && cols.every((c) => c.isRate) && t.labels.length > 1) {
      for (const c of cols) rows.push(...checkClause(c.name + ' 最高', t, id, original, true))
    } else rows.push(review('请单独核对排名声明。'))
  }
  if (!tail) return rows
  const gainPart = tail.match(/(?:较|比|对比)(.+?)分别\s*(提升|提高|增加|降低|下降)了?\s*(.*)$/)
  if (!gainPart || sd)
    return [...rows, review('剩余表述无法仅凭当前数字判断，请核实「' + tail.replace(/^[，,]/, '') + '」。')]
  const baselines = mentions(
    gainPart[1],
    t.labels.map((x) => [x]),
  )
  const amounts = gainPart[3].match(numberList)
  const deltas = amounts?.[1].split(/[、,，和及与]/).map((x) => x.trim()) || []
  const unit = gainPart[3].slice(amounts?.[0].length || 0).trim()
  if (
    baselines.length !== cols.length ||
    deltas.length !== cols.length ||
    baselines.some((b) => b.i === id) ||
    (unit !== '个百分点' && unit !== '') ||
    deltas.some((x) => x.includes('%') !== (unit === ''))
  )
    return [...rows, review('请核实各指标对应的基线、提升数值和单位。')]
  for (const [j, c] of cols.entries()) {
    const b = baselines[j].i
    const base = t.labels[b]
    if (/次优|第二/.test(gainPart[1])) {
      if (!c.isRate) rows.push(review(c.name + ' 的优劣方向需要人工确认。'))
      else {
        const best = Math.max(...c.nums.filter((_, k) => k !== id))
        const runner = t.labels.filter((_, k) => k !== id && Math.abs(c.nums[k] - best) < 1e-10)
        const ok = c.nums[id] > best && runner.includes(base)
        rows.push({
          original,
          subject: c.name + ' · 次优模型',
          status: ok ? 'ok' : 'diff',
          detail:
            '原文 ' +
            base +
            '，除 ' +
            label +
            ' 外最高为 ' +
            runner.join('、') +
            '（' +
            display(c, best) +
            '）。' +
            (c.nums[id] > best ? '' : label + ' 未单独排名第一。'),
        })
      }
    }
    const clause = label + ' 的 ' + c.name + ' 比 ' + base + ' ' + gainPart[2] + ' ' + deltas[j] + unit
    const comparison = checkClause(clause, t, id, original, true)
    for (const item of comparison) {
      item.detail = '原文' + gainPart[2] + ' ' + deltas[j] + unit + '，' + item.detail
      rows.push(item)
    }
  }
  return rows
}

function checkClause(s, t, selected, original, atomic = false) {
  const result = (status, subject, detail) => ({ status, subject, detail, original })
  const unknown = (why) => result('review', '需核实原句', why)
  if (/denote significance|显著性水平/i.test(s))
    return [unknown('这是显著性标记说明。请对照表注核实，均值和标准差不能单独验证显著性。')]
  if (uncertain.test(s)) return [unknown('含限定、否定、区间或显著性表述，请结合实验条件复核。')]
  if (!atomic && (/分别/.test(s) || spreadWord.test(s))) return listedClaims(s, t, selected, original)
  const ms = mentions(
    s,
    t.cols.map((c) => [...(aliases[c.name] || [c.name]), c.head]),
  )
  const unmatched = Object.keys(aliases).filter((k) => k !== 'Mean' && !t.cols.some((c) => c.name === k))
  const missing = mentions(
    s,
    unmatched.map((k) => aliases[k]),
  ).filter((r) => !ms.some((m) => r.start < m.end && r.end > m.start))
  if (missing.length)
    return [unknown('数据中未找到 ' + unmatched[missing[0].i] + ' 列，请补充该指标或拆分原句。')]
  const rs = mentions(
    s,
    t.labels.map((x) => [x]),
  ).filter((r) => {
    if (
      /^\d+$/.test(t.labels[r.i]) &&
      r.start > 0 &&
      !/(?:第|时间|t=|week |day )\s*$/i.test(s.slice(0, r.start))
    )
      return false
    return !ms.some((m) => r.start < m.end && r.end > m.start)
  })
  const ids = [...new Set(rs.map((x) => x.i))]
  if (ids.length === 2 && rs.length === 2) {
    const prefix = s.slice(0, rs[0].start),
      between = s.slice(rs[0].end, rs[1].start)
    const leading =
      (/(?:^|[，,])\s*以\s*$/.test(prefix) && /^\s*为(?:基线|基准|对照组?)\s*[,，]\s*$/.test(between)) ||
      (/(?:^|[，,])\s*(?:相比于?|相对|相较于?|compared (?:with|to))\s*$/i.test(prefix) &&
        /^\s*[,，]\s*$/.test(between))
    if (leading) {
      ids.reverse()
      s = s.replace(/相对增幅(?:约)?为\s*(?=\d+(?:\.\d+)?\s*%)/, '相对提高')
    }
  }
  if (
    ids.length === 2 &&
    /^(?:(?:与|和|相较于|相比于?|对比|compared (?:with|to))\s*)$/i.test(s.slice(0, rs[0].start))
  )
    ids.reverse()
  const ci = [...new Set(ms.map((x) => x.i))]
  const isRank = ranking.test(s),
    isGain = gain.test(s) && !/(?:提升|提高|下降|降低|增加)至/.test(s)
  const isCompare = comparative.test(s) || isGain
  const target = ids[0] ?? selected
  const explicit = ci.length > 0
  if (
    !explicit &&
    t.cols.length === 1 &&
    (/均值|平均|mean|average/i.test(s) ||
      (ids.length && /^(?:数值|值|value|score|得分)$/i.test(t.cols[0].name)))
  )
    ci.push(0)
  if (!ci.length) return [unknown('没有匹配表头的指标，请在原句中写出指标名。')]
  const c = t.cols[ci[0]]
  const v = (i) => display(c, c.nums[i])
  if (/逐步上升|持续上升|逐渐上升|递增|逐步下降|持续下降|逐渐下降|递减|steadily (increas|decreas)/i.test(s)) {
    if (t.labels.length < 2 || ci.length !== 1) return [unknown('趋势核对需要至少两行和一个指标。')]
    const sign = /下降|递减|decreas/i.test(s) ? -1 : 1
    const bad = c.nums.findIndex((x, i, a) => i > 0 && (x - a[i - 1]) * sign <= 0)
    return [
      result(
        bad < 0 ? 'ok' : 'diff',
        c.name + ' · 按表格行序',
        bad < 0
          ? '每相邻两行都符合该方向。'
          : t.labels[bad - 1] +
              ' ' +
              v(bad - 1) +
              ' → ' +
              t.labels[bad] +
              ' ' +
              v(bad) +
              '，不符合严格单调变化。',
      ),
    ]
  }
  if (target == null || target < 0)
    return [unknown('未确定对象，请在句中写出首列名称，或指定省略主语时的核对行。')]
  const label = t.labels[target]
  if (isCompare) {
    if (ids.length !== 2 || ci.length !== 1 || isRank)
      return [unknown('比较关系不明确，请写成「A 的 F1 比 B 提升 2 个百分点」。')]
    const [a, b] = ids,
      down = /降低|下降|减少|低于|小于|低了?|lower|decreas/i.test(s)
    const delta = c.nums[a] - c.nums[b],
      subject = label + ' 与 ' + t.labels[b] + ' · ' + c.name
    const pair = v(a) + ' 对 ' + v(b)
    const m = s.match(
      /(?:提升|提高|增加|上升|降低|下降|减少|高|低|by)\s*(?:了)?\s*(\d+(?:\.\d+)?)\s*(个百分点|percentage points?|%|个点)?/i,
    )
    if (m) {
      let amount = delta * (down ? -1 : 1),
        unit = m[2] || ''
      if (unit === '%') {
        if (c.nums[b] <= 0) return [unknown('基线不为正，无法可靠计算相对变化。')]
        amount = (amount / c.nums[b]) * 100
      } else if ((unit && !c.percent) || (!unit && c.percent))
        return [unknown('请区分相对百分比 % 和绝对差值「个百分点」。')]
      return [
        result(
          closeAtPrecision(amount, m[1]) ? 'ok' : 'diff',
          subject,
          pair +
            '，实际' +
            (unit === '%' ? '相对' : '') +
            (down ? '下降' : '提升') +
            ' ' +
            fmt(amount) +
            unit +
            '。',
        ),
      ]
    }
    if (!comparative.test(s) || /提升|降低|增加|下降|减少|提高|\d\s*%/.test(s))
      return [unknown('请将数值和比较结论分成两句核对。')]
    const best = /优于|better|outperforms/i.test(s)
    const lower = ['Loss', 'RMSE', 'MAE', 'MSE'].includes(c.name)
    if (best && !lower && !c.isRate && c.name !== 'R²') return [unknown('该指标的优劣方向未定义。')]
    return [
      result(
        (best ? lower : down) ? (delta < 0 ? 'ok' : 'diff') : delta > 0 ? 'ok' : 'diff',
        subject,
        pair + '。',
      ),
    ]
  }
  if (ids.length > 1) return [unknown('一句中有多个对象，请按对象拆分句子。')]
  if (isRank) {
    if (t.incomplete) return [unknown('部分行未能读取，无法确认全表排名。')]
    const orders = [...s.matchAll(/\b(highest|lowest)\b/gi)]
    const mixed = new Set(orders.map((r) => r[1].toLowerCase())).size > 1
    if (mixed) {
      if (
        orders.length !== ms.length ||
        ci.length !== ms.length ||
        !orders.every((r, j) => r.index < ms[j].start && (j === 0 || r.index >= ms[j - 1].end))
      )
        return [unknown('多个排名方向无法确定对应的指标。')]
      if (/sole|unique|only|second|third/i.test(s)) return [unknown('排名含额外限定，请分别确认各项指标。')]
    }
    if (/\d\s*%|(?:为|达到|of|is)\s*\d/i.test(s)) return [unknown('请把排名与具体分数拆成两句核对。')]
    if (t.labels.length < 2 || /(最高|最低|最佳|最优).*(最高|最低|最佳|最优)/.test(s))
      return [unknown('请提供多个对象，并分别描述每个排名。')]
    return ci.map((i) => {
      const col = t.cols[i],
        lower = ['Loss', 'RMSE', 'MAE', 'MSE'].includes(col.name)
      const best = !/最低|最高|highest|lowest/i.test(s)
      if (best && !lower && !col.isRate && col.name !== 'R²')
        return unknown(col.name + ' 的优劣方向未定义，请写明最高或最低。')
      const min = mixed
        ? orders[ci.indexOf(i)][1].toLowerCase() === 'lowest'
        : best
          ? lower
          : /最低|lowest/i.test(s)
      const extreme = (min ? Math.min : Math.max)(...col.nums)
      const winners = t.labels.filter((_, j) => Math.abs(col.nums[j] - extreme) < 1e-10)
      const ok = winners.includes(label) && (!/唯一|独占|sole/i.test(s) || winners.length === 1)
      return result(
        ok ? 'ok' : 'diff',
        label + ' · ' + col.name,
        (winners.length > 1 ? '并列' : '') +
          (min ? '最低' : '最高') +
          '为 ' +
          winners.join('、') +
          '（' +
          display(col, extreme) +
          '），' +
          label +
          ' 为 ' +
          display(col, col.nums[target]) +
          '。',
      )
    })
  }
  const hits = explicit ? ms : [{ i: 0, end: rs[0]?.end ?? s.search(/均值|平均值?|mean|average/i) }]
  return hits.map((h, j) => {
    const col = t.cols[h.i],
      span = s.slice(h.end, hits[j + 1]?.start)
    const m = span
      .trim()
      .replace(/^(?:平均值?|均值|mean|average|提升至|提高至|下降至|降低至|增加至)/i, '')
      .replace(/^(?:score\s*)?[(（]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?)\s*[)）]/i, '$1')
      .match(numClaim)
    if (!m || (m[2] && m[2] !== '%') || /±|[~～]|至\s*\d|\d\s*-\s*\d|\d\s*%?\s*(?:到|和|或)\s*\d/.test(span))
      return unknown(col.name + ' 未识别为单个明确数值。')
    if (!Number.isFinite(Number(m[1])) || !Number.isFinite(10 ** Number(m[1].split(/[eE]/)[1] || 0)))
      return unknown('数字超出范围。')
    if (m[2] && !col.percent) return unknown(col.name + ' 的单位与表格不同，请标明 % 或确认表头。')
    if (col.unit) {
      const unit = span
        .slice(span.indexOf(m[0]) + m[0].length)
        .trim()
        .match(/^[a-zA-Zμ°℃/]+|^(?:毫秒|秒|分钟|小时|克|千克|米|毫升)/)?.[0]
      if (unit && unit !== col.unit)
        return unknown('表头单位为 ' + col.unit + '，请核实原句单位 ' + unit + '。')
    }
    if (col.isRate && !m[2] && Number(m[1]) === 1 && col.nums[target] !== 100)
      return unknown('原文中的 1 可能是比例或百分数，请注明单位。')
    const factor = col.isRate && !m[2] && Math.abs(+m[1]) <= 1 ? 100 : 1
    const expected = col.nums[target] / factor
    const diff = Math.abs(col.nums[target] - Number(m[1]) * factor)
    const ok = closeAtPrecision(expected, m[1])
    const detail =
      '原文 ' +
      m[1] +
      (m[2] || '') +
      '，数据 ' +
      display(col, col.nums[target]) +
      (ok ? '，按原文精度一致。' : '，相差 ' + fmt(diff) + (col.percent ? ' 个百分点' : col.unit) + '。')
    return result(ok ? 'ok' : 'diff', label + ' · ' + col.name, detail)
  })
}
function audit(t, text, selected = -1) {
  if (!text.trim()) throw Error('请上传或粘贴分析文字。')
  if (text.length > 60000) throw Error('请选取需要核对的段落，最多 60,000 字。')
  const sentences = text
    .split(/[\n；;。！？!?]+|\.(?=\s|$)/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!sentences.length || sentences.length > 500) throw Error('请提供 1 至 500 句结论。')
  const id = t.labels.length === 1 ? 0 : selected
  return sentences.flatMap((raw) => {
    const s = clean(raw)
    if (s.length > 2000)
      return [{ status: 'review', subject: '待确认', original: raw, detail: '句子过长，请拆分。' }]
    if (/分别/.test(s) || spreadWord.test(s)) return checkClause(s, t, id, raw)
    const parts = s.split(/[,，]\s*/)
    if (
      parts.length > 1 &&
      parts.every(
        (p) =>
          mentions(
            p,
            t.labels.map((x) => [x]),
          ).length &&
          mentions(
            p,
            t.cols.map((c) => aliases[c.name] || [c.name]),
          ).length,
      )
    )
      return parts.flatMap((p) => checkClause(p, t, id, raw))
    return checkClause(s, t, id, raw)
  })
}
if (typeof module !== 'undefined')
  module.exports = {
    audit,
    evidence,
    matrix,
    metricName,
    aliases,
    mentions,
    display,
    closeAtPrecision,
    fmt,
    clean,
  }
