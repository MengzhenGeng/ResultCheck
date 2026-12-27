'use strict'
// Keep table values independent of model-proposed interpretations and verdicts.
const semantic = (() => {
  const rules =
    typeof module === 'undefined'
      ? { aliases, mentions, display, closeAtPrecision, fmt, clean }
      : require('./core.js')
  const kinds = {
    value: '数值',
    sd: '标准差',
    highest: '最高',
    lowest: '最低',
    higher: '高于',
    lower: '低于',
    increase: '提高',
    decrease: '降低',
    runner_up: '次优模型',
  }
  const needBaseline = new Set(['higher', 'lower', 'increase', 'decrease', 'runner_up'])
  const needsNumber = new Set(['increase', 'decrease', 'value', 'sd'])
  function split(text) {
    const parts = []
    for (let line of text
      .replace(/(F1|ROC|PR)-\s+(score|AUC)\b/gi, '$1-$2')
      .split(/\n+|(?<=[。！？!?])|(?<!\bFig|\bEq|\bTab|\bet al|\be\.g|\bi\.e)\.(?=\s|$)/i)) {
      line = line.trim()
      while (line.length > 2000) {
        const cut = line.slice(0, 2000).search(/[,，;；\s][^,，;；\s]*$/)
        const end = cut > 1000 ? cut + 1 : /[\uD800-\uDBFF]/.test(line[1999]) ? 1999 : 2000
        parts.push(line.slice(0, end))
        line = line.slice(end).trim()
      }
      if (line) parts.push(line)
    }
    return parts
  }
  function paragraphs(text) {
    const sentences = [],
      positions = []
    for (const [pos, line] of text.split(/\n+/).entries()) {
      for (const [order, s] of split(line).entries()) {
        sentences.push(s)
        positions.push([pos, order])
      }
    }
    return { sentences, positions }
  }
  function prepare(t, text, selected) {
    const { sentences, positions } = paragraphs(text)
    if (!sentences.length) throw Error('请先输入分析文字。')
    return {
      sentences,
      positions,
      labels: t.labels,
      metrics: t.cols.map((c) => c.name),
      default: t.labels[selected] || '',
    }
  }

  // Match complete numeric tokens. "5" inside "95.0%" is not a source.
  function tokens(s) {
    const found = [
      ...rules
        .clean(s)
        .matchAll(
          /(?<![A-Za-z0-9_.])[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?!\d|\.\d)\s*(?:%|个百分点|percentage points?|个点)?/gi,
        ),
    ]
    return found.map((m) => {
      const v = m[0].trim()
      const unit = v.endsWith('%') ? '%' : /个百分点|个点|percentage points?/i.test(v) ? 'pp' : 'raw'
      return {
        number: v.replace(/\s*(%|个百分点|percentage points?|个点)$/i, ''),
        unit,
        index: m.index,
        end: m.index + v.length,
      }
    })
  }
  function unitFor(values, i, s) {
    if (values[i].unit !== 'raw') return values[i].unit
    for (let j = i + 1; j < values.length; j++) {
      if (!/^\s*(?:[、,，和及与]|,?\s*and)\s*$/i.test(s.slice(values[j - 1].end, values[j].index))) break
      if (values[j].unit !== 'raw') return values[j].unit
    }
    return 'raw'
  }
  const units = { raw: '', '%': '%', pp: ' 个百分点' }
  const review = (original, detail) => ({ status: 'review', subject: '需核实原句', original, detail })

  // Normalize PDF math glyphs without collapsing ordinary multi-word names.
  const normal = (s) =>
    (s || '')
      .replace(/[\uE000-\uF8FF]/g, '')
      .replace(/[\u{1D400}-\u{1D7FF}](?:\s*[\u{1D400}-\u{1D7FF}])*/gu, (x) =>
        x.normalize('NFKC').replace(/\s/g, ''),
      )
      .replace(/(ROC|PR|F1)[‑–-]\s*(AUC|score)\b/gi, '$1-$2')
  function resolve(names, name) {
    if (!name || names.includes(name)) return name
    const key = (x) =>
      normal(x)
        .replace(/\s*([&+])\s*/g, '$1')
        .toLowerCase()
    const hits = names.filter((x) => key(x) === key(name))
    return hits.length === 1 ? hits[0] : name
  }
  function canonical(t, r) {
    const metrics = t.cols.map((c) => c.name)
    const metric = metrics.includes(r.metric)
      ? r.metric
      : metrics.find(
          (m) => Object.hasOwn(rules.aliases, m) && rules.aliases[m].includes(normal(r.metric).toLowerCase()),
        ) || resolve(metrics, r.metric)
    return { ...r, metric, target: resolve(t.labels, r.target), baseline: resolve(t.labels, r.baseline) }
  }
  function scope(data, i) {
    const p = data.positions
    const same = (j) => !p || p[j][0] === p[i][0]
    const prior = [
      ...(same(0) ? data.context || [] : []),
      ...data.sentences.slice(0, i).filter((_, j) => same(j)),
    ]
    const later = data.later || data.sentences.slice(i + 1).filter((_, j) => same(i + 1 + j))
    return { prior, later }
  }
  function direction(s) {
    const up =
      /提升|提高|上升|增加|增长|增幅|高于|超过|比[^，。；,;]{1,40}高\s*\d|\b(?:increas|higher|gain|rose|rises?|exceed)/i.test(
        s,
      )
    const down =
      /降低|下降|减少|下滑|降幅|低于|比[^，。；,;]{1,40}低\s*\d|\b(?:decreas|lower|reduc|drop|declin|fell|fall)/i.test(
        s,
      )
    return up === down ? '' : up ? 'increase' : 'decrease'
  }
  // Only use the operation and row structure. Scores play no role in selecting a pair.
  function operation(t, text) {
    const s = normal(text)
    const plus =
      /(?:introduction of|introduc(?:ing|ed)|adding|引入|加入|增加了?|添加|启用)\s*(?:the\s+)?([A-Za-z0-9_-]+)/gi
    const minus =
      /(?:remov(?:ing|al of)|excluding|移除|去掉|去除|删除|剔除|禁用)\s*(?:the\s+)?([A-Za-z0-9_-]+)/gi
    const ops = [
      ...[...s.matchAll(plus)].map((m) => [true, m]),
      ...[...s.matchAll(minus)].map((m) => [false, m]),
    ].filter(([, m]) => !/^\d+$/.test(m[1]))
    if (ops.length !== 1) return
    const [add, m] = ops[0],
      component = m[1].toUpperCase()
    const labels = t.labels.map((x) => normal(x).trim().toUpperCase())
    if (
      new Set(labels).size !== labels.length ||
      /(?:\bor\b|或)\s*\w+/i.test(s.slice(m.index + m[0].length, m.index + m[0].length + 12))
    )
      return
    const withRow = labels.indexOf('WITH ' + component),
      without = labels.indexOf('WITHOUT ' + component)
    const pair = (a, b) => ({ target: t.labels[a], baseline: t.labels[b], evidence: m[0] })
    if (withRow >= 0 && without >= 0 && labels.length === 2)
      return add ? pair(withRow, without) : pair(without, withRow)
    const sets = labels.map((x) => x.split(/\s*[&+]\s*/))
    const all = new Set(sets.flat())
    if (!all.has(component) || !sets.some((x) => x.length > 1)) return
    const matches = []
    for (const [b, base] of sets.entries()) {
      if (base.includes(component) === add) continue
      const identified =
        !add && /\b(?:full|complete)\b|完整|全部/i.test(s)
          ? base.length === all.size
          : rules.mentions(s, [[normal(t.labels[b])]]).length &&
            /compared with|based on|alone|相较|单独|基础上/i.test(s)
      if (!identified) continue
      const next = add ? [...base, component] : base.filter((x) => x !== component)
      for (const [a, parts] of sets.entries())
        if (next.length === parts.length && next.every((x) => parts.includes(x))) matches.push(pair(a, b))
    }
    if (matches.length === 1) return matches[0]
  }
  function comparisonSubject(t, s) {
    const labels = t.labels.map((x) => [normal(x)])
    const refs = rules.mentions(normal(s), labels).filter((m) => {
      const before = normal(s).slice(0, m.start),
        after = normal(s).slice(m.end)
      return (
        /(?:compared (?:to|with)|relative to|against|baseline (?:is|was)|基线(?:为|是)|相较于?|相比于?)\s*$/i.test(
          before,
        ) || /^(?:\s*(?:为|作为)(?:比较)?(?:参照|基线|对照)|\s+as (?:the )?baseline)/i.test(after)
      )
    })
    const hits = [...new Set(refs.map((m) => t.labels[m.i]))]
    return hits.length === 1 ? hits[0] : null
  }
  function interpret(original, r) {
    return {
      status: 'note',
      subject: '解释性陈述 · 未作数值判断',
      original,
      detail: r.reason || '该解释需要表格以外的证据。',
    }
  }

  function allMetrics(s, t) {
    if (/部分|except/i.test(s)) return false
    if (/全部指标|各项指标|all (?:the |evaluation )?metrics/i.test(s)) return true
    const count = /\ball (two|three|four|five|\d+) metrics/i.exec(s)?.[1].toLowerCase()
    return count && ({ two: 2, three: 3, four: 4, five: 5 }[count] || Number(count)) === t.cols.length
  }
  function verify(t, data, r) {
    if (r.kind === 'interpretation') return interpret(data.sentences[r.sentence - 1], r)
    r = canonical(t, r)
    const { sentence, metric, number, unit } = r
    let { kind, target, baseline } = r
    const original = data.sentences[sentence - 1],
      s = rules.clean(original)
    const hold = (why) => ({
      ...review(original, why),
      subject: [target, metric, '需核实原句'].filter(Boolean).join(' · '),
    })
    const { prior, later } = scope(data, sentence - 1)
    const basis = r.basis?.trim()
    const supported =
      basis &&
      basis.length >= 2 &&
      basis.length <= 160 &&
      [s, ...prior, ...later].some((x) => x.includes(basis))
    if (basis && !supported) return hold('模型引用的依据不在本句或同段已选原文中。')
    const source = supported ? basis : ''
    const context = [...prior.slice(-2), source, s].join('\n')
    const op = operation(t, s) || (source && operation(t, source))
    const evidence = []
    if (source && (!op || source !== op.evidence)) evidence.push('原文依据“' + source + '”')
    if (kind === 'change') {
      const inferred = direction(s) || direction(source)
      if (!inferred) return hold('原句及引用的上下文未给出唯一的变化方向。')
      kind = inferred
    }
    const pair = needBaseline.has(kind)
    if (pair && op) {
      if ((target && target !== op.target) || (baseline && baseline !== op.baseline))
        return hold('提取的比较对象与消融操作冲突，按操作应为 ' + op.baseline + ' → ' + op.target + '。')
      target = op.target
      baseline = op.baseline
      evidence.push('按“' + op.evidence + '”和表中配置推断 ' + baseline + ' → ' + target)
    } else if (pair && kind !== 'runner_up') {
      const base = comparisonSubject(t, s) || comparisonSubject(t, source)
      if (base && baseline && base !== baseline && !/分别|respectively/i.test(s))
        return hold('提取基线与原文指定的 ' + base + ' 冲突。')
      if (!baseline && base) {
        baseline = base
        evidence.push('原文指定基线 ' + base)
      }
    }
    if (['increase', 'decrease', 'higher', 'lower'].includes(kind)) {
      const clauses = s.split(/\b(?:but|whereas|while)\b|(?:，|,)?(?:而|但|然而)|[；;]/i)
      const focused =
        metric &&
        clauses.filter(
          (x) =>
            rules.mentions(normal(x), [
              Object.hasOwn(rules.aliases, metric) ? rules.aliases[metric] : [metric],
            ]).length,
        )
      const clause = focused?.length === 1 ? focused[0] : s
      const dir = direction(clause) || direction(source)
      if (dir && (dir === 'increase') !== ['increase', 'higher'].includes(kind))
        return hold('提取的变化方向与原文用词冲突，请核实比较顺序。')
      if (
        !dir &&
        !supported &&
        !/偏高|偏低|更高|更低|比.+[高低]|优于|优势|领先|劣势|劣于|better|worse|outperform|surpass|improv|increas|decreas|reduc|提升|下降|提高|降低/i.test(
          clause + ' ' + source,
        )
      )
        return hold('缺少支持变化方向的原文依据。')
    }
    if (kind === 'review') return hold(r.reason ? '模型提示 · ' + r.reason : '原句需要结合实验条件解释。')
    if (!Object.hasOwn(kinds, kind)) return hold('提取的声明类型无法核对。')
    if (
      /并非|没有|未能|不(?:是|高于|低于|超过|及|优于|一定|显著|比)|未(?:达到|超过|提高|提升|下降|显著)|至少|至多|置信区间|[<>≤≥]|\b(?:not|never|at least|at most)\b|confidence interval/i.test(
        s,
      )
    )
      return hold('含否定、边界或区间，请核实上下文。')
    const a = t.labels.indexOf(target),
      b = t.labels.indexOf(baseline)
    const c = t.cols.find((x) => x.name === metric)
    if (a < 0 || !c) return hold('无法将提取的对象和指标定位到当前表格。')
    if (pair && (b < 0 || a === b)) return hold('基线不存在或与目标相同。')
    const quoted = (phrase) =>
      typeof phrase === 'string' &&
      phrase.trim().length >= 2 &&
      phrase.length <= 80 &&
      /[a-z一-鿿]/i.test(phrase) &&
      context.includes(phrase)
    const linkedTarget =
      quoted(r.targetText) &&
      !/(?:前者|后者|该模型|本方法|the former|the latter|this model)/i.test(r.targetText)
    const labels = t.labels.map((x) => [normal(x)])
    const current = rules.mentions(normal(s), labels).map((m) => m.i)
    const referenced = rules.mentions(normal(context), labels).map((m) => m.i)
    if (
      (!(pair && op) &&
        !referenced.includes(a) &&
        !linkedTarget &&
        target !== data.default &&
        t.labels.length !== 1) ||
      (pair && !op && !referenced.includes(b)) ||
      (!pair &&
        current.length &&
        !current.includes(a) &&
        !/(前者|后者|其|该模型|本方法|former|latter|ours)/i.test(s))
    )
      return hold('原句和已引用上下文中无法找到对应对象，请核实代词所指。')
    const columns = t.cols.map((x) => [
      ...(Object.hasOwn(rules.aliases, x.name) ? rules.aliases[x.name] : [x.name]),
      x.head,
    ])
    const here = rules.mentions(normal(s), columns)
    const metricIndices = (here.length ? here : rules.mentions(normal(context), columns)).map((m) => m.i)
    const linkedMetric = !metricIndices.length && (quoted(r.metricText) || allMetrics(s, t))
    if (!metricIndices.includes(t.cols.indexOf(c)) && !linkedMetric)
      return hold('原文未明确出现 ' + metric + ' 或其常用别名，请确认指标。')
    const numeric = needsNumber.has(kind)
    if (numeric) {
      const nums = tokens(s)
      if (
        !Object.hasOwn(units, unit) ||
        typeof number !== 'string' ||
        !Number.isFinite(+number) ||
        !nums.some((v, i) => v.number === number && unitFor(nums, i, s) === unit)
      )
        return hold('提取的数字或单位无法逐字对应原句，未用于计算。')
    }
    const subject = target + ' · ' + metric + ' · ' + kinds[kind]
    const result = (ok, statement, detail) => ({
      original,
      subject,
      statement:
        statement +
        (linkedMetric && r.metricText ? ' · 模型将“' + r.metricText + '”理解为 ' + metric : '') +
        (evidence.length ? ' · ' + evidence.join(' · ') : '') +
        (!referenced.includes(a) && linkedTarget ? ' · 模型将“' + r.targetText + '”理解为 ' + target : ''),
      status: ok ? 'ok' : 'diff',
      detail,
    })
    return calculate(t, { ...r, kind, target, baseline }, s, context, c, a, b, result, hold)
  }
  function calculate(t, claim, s, context, c, a, b, result, hold) {
    const { kind, target, metric, baseline, number, unit } = claim
    const numeric = needsNumber.has(kind)
    const score = c.nums[a],
      show = (x) => rules.display(c, x)
    const equal = (x) => rules.closeAtPrecision(x, number)
    if (kind === 'value' || kind === 'sd') {
      const sd = kind === 'sd'
      if (sd && (!t.sdConfirmed || c.spreads[a] === null))
        return hold('请先确认表注中标准差的含义，或补充该列。')
      if (sd && !/标准差|standard deviation|\bSD\b/i.test(context)) return hold('请确认原文报告的是标准差。')
      if (unit === 'pp' || (unit === '%' && !c.percent)) return hold('数值与表头的单位不相符。')
      if (c.unit) {
        const idx = tokens(s).find((x) => x.number === number).end
        const suffix = s
          .slice(idx)
          .trim()
          .match(/^[a-zA-Zμ°℃/]+|^(?:毫秒|秒|分钟|小时|克|千克|米|毫升)/)?.[0]
        if (suffix && suffix !== c.unit) return hold('请确认原文单位与 ' + c.unit + ' 一致。')
      }
      const n = sd ? c.spreads[a] : score
      if (unit === 'raw' && c.isRate && +number === 1 && n !== 100) return hold('请确认 1 是比例还是百分数。')
      const factor = unit === 'raw' && c.isRate && Math.abs(+number) <= 1 && (!sd || c.ratio) ? 100 : 1
      const ok = equal(n / factor)
      return result(
        ok,
        target +
          ' 的 ' +
          metric +
          (sd ? ' 标准差' : ' ') +
          '为 ' +
          number +
          units[unit] +
          (unit === 'raw' ? c.unit : ''),
        '表中为 ' +
          show(n) +
          (ok
            ? '，按原文精度一致。'
            : '，相差 ' +
              rules.fmt(Math.abs(n - Number(number) * factor)) +
              (c.percent ? ' 个百分点' : c.unit) +
              '。'),
      )
    }
    if (t.labels.length < 2) return hold('需要至少两个对象才能比较。')
    if (kind === 'highest' || kind === 'lowest' || kind === 'runner_up') {
      if (t.excluded?.length) return hold('此表部分模型未列出逐任务分数，无法判断全部模型排名。')
      const runner = kind === 'runner_up'
      if (runner && (!c.isRate || !/次优|第二|runner.up|second.best/i.test(s)))
        return hold('无法确认次优模型的排名方向。')
      const other = c.nums.filter((_, i) => !runner || i !== a)
      const best = (kind === 'lowest' ? Math.min : Math.max)(...other)
      const winners = t.labels.filter((_, i) => (!runner || i !== a) && Math.abs(c.nums[i] - best) < 1e-10)
      const ok = runner
        ? score > best && winners.includes(baseline)
        : winners.includes(target) && (!/唯一|独占|sole/i.test(s) || winners.length === 1)
      return result(
        ok,
        target + ' 的 ' + metric + (runner ? ' 排名第一，次优为 ' + baseline : kinds[kind]),
        (runner ? '除 ' + target + ' 外最高' : kinds[kind]) +
          '为 ' +
          winners.join('、') +
          '（' +
          show(best) +
          '），' +
          target +
          ' 为 ' +
          show(score) +
          '。',
      )
    }
    const base = c.nums[b],
      delta = score - base
    const detail = target + ' ' + show(score) + '，' + baseline + ' ' + show(base)
    if (!numeric)
      return result(
        kind === 'higher' ? delta > 0 : delta < 0,
        target + ' 的 ' + metric + ' ' + kinds[kind] + ' ' + baseline,
        detail + '。',
      )
    if ((unit === 'pp' && !c.percent) || (unit === 'raw' && c.percent) || +number < 0)
      return hold('无法判断变化单位或方向，请明确百分比或百分点。')
    if (unit === '%' && base <= 0) return hold('基线非正，无法核算相对变化。')
    const change = delta * (kind === 'decrease' ? -1 : 1) * (unit === '%' ? 100 / base : 1)
    return result(
      equal(change),
      target + ' 的 ' + metric + ' 相比 ' + baseline + ' ' + kinds[kind] + ' ' + number + units[unit],
      detail +
        '。按表中值计算，' +
        (unit === '%' ? '相对' : '') +
        (delta < 0 ? '降低' : '提高') +
        ' ' +
        rules.fmt(Math.abs(change)) +
        units[unit] +
        (unit === '%' && c.percent ? '，绝对差为 ' + rules.fmt(Math.abs(delta)) + ' 个百分点' : '') +
        '。',
    )
  }

  // Restore omitted arithmetic fields only when the source is unambiguous.
  // Never take the reported number from the actual scores or from model prose.
  function completeCalculation(t, s, c) {
    if (c.verdict === 'note' || c.verdict === 'review' || c.uncertain) return c
    const text = rules.clean(s)
    const values = tokens(text)
    const quantities = values
      .map((v, i) => ({ ...v, unit: unitFor(values, i, text) }))
      .filter((v) => v.unit !== 'raw')
    if (
      !c.kind &&
      quantities.length === 1 &&
      quantities[0].unit === '%' &&
      !/标准差|误差|显著|增幅|降幅|变化|提升|提高|下降|降低|未达到|不高于|不低于|[<>≤≥]|\b(?:not|decreas\w*|increas\w*|higher|lower|gain|sd|deviation|difference|confidence)\b/i.test(
        s,
      ) &&
      /(?:为|是|达到|of|was|is|reaches|at|=)\s*$/i.test(text.slice(0, quantities[0].index))
    ) {
      const rows = rules.mentions(
        normal(s),
        t.labels.map((x) => [normal(x)]),
      )
      const cols = rules.mentions(
        normal(s),
        t.cols.map((x) => (Object.hasOwn(rules.aliases, x.name) ? rules.aliases[x.name] : [x.name])),
      )
      if (rows.length === 1 && cols.length === 1) {
        const target = t.labels[rows[0].i],
          metric = t.cols[cols[0].i].name
        if ((!c.target || c.target === target) && (!c.metric || c.metric === metric))
          c = { ...c, target, metric, kind: 'value', unit: '%', recovered: true }
      }
    }
    if (['higher', 'lower'].includes(c.kind) && c.number && c.unit === 'pp')
      c = { ...c, kind: c.kind === 'higher' ? 'increase' : 'decrease' }
    if (
      needsNumber.has(c.kind) &&
      !c.number &&
      ['%', 'pp'].includes(c.unit) &&
      quantities.length === 1 &&
      quantities[0].unit === c.unit
    ) {
      c = { ...c, number: quantities[0].number, recovered: true }
    }
    return c
  }

  // Keep model and local verdicts separately. Do not re-parse free-form interpretations.
  function decide(t, data, claim) {
    const original = data.sentences[claim.sentence - 1]
    // PDF text may encode a printed percent as LaTeX. Preserve the original quote and its precision.
    const s = original.replace(/(\d)\s*\\%/g, '$1%')
    const c = t ? completeCalculation(t, s, canonical(t, claim)) : claim,
      kind = c.kind
    const modelStatus = c.verdict
    const base = {
      original,
      modelStatus,
      status: modelStatus,
      subject: c.statement || [c.target, c.metric, kinds[kind]].filter(Boolean).join(' · ') || '模型分析',
      detail: c.reason || '缺少判断依据。',
    }
    const hold = (why) => ({ ...base, status: 'review', detail: why + ' 模型依据：' + base.detail })
    if (modelStatus === 'note') return base
    const { prior, later } = scope(data, c.sentence - 1)
    const source = c.basis?.trim()
    const quotedText = (x) =>
      normal(rules.clean(x))
        .replace(/([。！？])\s+/g, '$1')
        .replace(/\s+/g, ' ')
        .replace(/[。.]$/, '')
        .trim()
    if (
      source &&
      (!quotedText(source) ||
        ![s, ...prior, ...later, ...(data.passage ? data.passage.split(/\n\n\[…\]\n\n/) : [])].some((text) =>
          quotedText(text).includes(quotedText(source)),
        ))
    )
      return hold('模型引文无法在已选正文中定位。')
    if (source) base.statement = '原文依据“' + source + '”'
    if (c.uncertain) return hold('模型仍有疑问。')
    if (!Object.hasOwn(kinds, kind)) return { ...base, detail: '模型分析（未作算术复算）· ' + base.detail }
    if (!t) return hold('未找到所引用的数据表。')
    const column = t.cols.find((x) => x.name === c.metric)
    const a = t.labels.indexOf(c.target),
      b = t.labels.indexOf(c.baseline)
    if (!column || a < 0 || (needBaseline.has(kind) && (b < 0 || a === b)))
      return hold('表中找不到对应的对象、基线或指标。')
    const text = rules.clean(s)
    const numeric = needsNumber.has(kind)
    if (numeric) {
      const numbers = tokens(text)
      const valid = numbers.some((x, i) => x.number === c.number && unitFor(numbers, i, text) === c.unit)
      if (!valid || !Number.isFinite(+c.number)) return hold('原句数字、精度或单位与模型取值不符。')
    }
    const op = needBaseline.has(kind) && operation(t, s)
    if (op && (op.target !== c.target || op.baseline !== c.baseline)) return hold('消融操作与所选配置冲突。')
    const anchors = rules
      .mentions(
        normal(s),
        t.labels.map((x) => [normal(x)]),
      )
      .map((x) => x.i)
    if (kind === 'value' && anchors.length === 1 && anchors[0] !== a && !source)
      return hold('原句点名了另一对象。')
    const local = calculate(
      t,
      c,
      text,
      prior.concat(source || '', s).join('\n'),
      column,
      a,
      b,
      (ok, statement, detail) => ({ status: ok ? 'ok' : 'diff', statement, detail }),
      (detail) => ({ status: 'review', detail }),
    )
    if (local.status === 'review') return hold(local.detail)
    const strong =
      numeric &&
      (op || (anchors.includes(a) && (!needBaseline.has(kind) || anchors.includes(b)))) &&
      !/未达到|不超过|并非|至少|至多|[<>≤≥]|\b(?:not|at least|at most|between)\b/i.test(s) &&
      tokens(text).filter((x) => x.number === c.number).length === 1 &&
      ((c.metricText?.length >= 2 && s.includes(c.metricText)) ||
        rules.mentions(normal(s), [
          Object.hasOwn(rules.aliases, c.metric) ? rules.aliases[c.metric] : [c.metric],
        ]).length > 0)
    const conflict = local.status !== modelStatus
    // Disputes about meaning, ranking or scope cannot be settled by an arithmetic check.
    const decisive =
      strong && modelStatus !== 'review' && (kind === 'value' || kind === 'sd' || direction(text) === kind)
    const status = conflict && !decisive ? 'review' : local.status
    return {
      ...base,
      status,
      localStatus: local.status,
      statement: [local.statement, c.recovered ? '缺失字段按原句唯一对应值补全' : '', base.statement]
        .filter(Boolean)
        .join(' · '),
      detail:
        (conflict
          ? decisive
            ? '模型与算术结果冲突，按原文精度采用复算值。'
            : '两种判断有分歧，需核实语义。'
          : '') +
        '本机复算 · ' +
        local.detail +
        ' 模型依据 · ' +
        base.detail,
    }
  }

  function reconcile(t, data, claims) {
    const rows = []
    data.sentences.forEach((s, i) => {
      const items = claims.filter((r) => r.sentence === i + 1)
      if (!items.length && data.ignored?.includes(i + 1)) return
      if (!items.length) {
        rows.push(review(s, '模型没有提取这句，未作一致性判断。'))
        return
      }
      const checked = items
        .map((r) => verify(t, data, r))
        .filter(
          (row, j, all) =>
            all.findIndex(
              (x) =>
                x.status === row.status &&
                x.subject === row.subject &&
                x.detail === row.detail &&
                x.statement === row.statement,
            ) === j,
        )
      rows.push(...checked)
      if (!checked.some((r) => r.status === 'review')) {
        const nums = tokens(s)
        const coverage = data.coverage || items
        const missed = nums.some(
          (v, j) =>
            unitFor(nums, j, rules.clean(s)) !== 'raw' &&
            !coverage.some((r) => (needsNumber.has(r.kind) || r.kind === 'change') && r.number === v.number),
        )
        if (missed && !data.skipCoverage)
          rows.push(review(s, '原句还有未提取的百分数或百分点，请核实遗漏的数值。'))
      }
    })
    return rows
  }
  return { prepare, paragraphs, reconcile, split, canonical, interpret, decide }
})()
if (typeof module !== 'undefined') module.exports = semantic
