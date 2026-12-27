'use strict'
// Local triage is intentionally separate from the unfiltered reading supplied to DeepSeek.
const localReview = (() => {
  const result =
    /最好|最强|最高|最低|最优|最佳|最差|优于|高于|低于|超过|不及|排名|位列|排在第|相比.+更|名列|居第|分列|并列|显著(?:性差异|更|优|改善|提升|提高|降低)|上升|下降|递增|递减|提高|降低|减少|增加|增长|增幅|提升|差距|差值|相差|落后|领先|表现(?:更|不)|更稳定|稳步|(?:highest|lowest|best|worst|improved?|outperform\w*|exceed\w*|higher|lower|increas\w*|decreas\w*|ranked|rose|fell|better|worse)\b/i
  const measurement =
    /准确率|召回率|精确率|正确率|平均值|均值|损失|误差|得分|标准差|精度|准确度|[A-Za-z]*AUC|\b(?:accuracy|precision|recall|F1|RMSE|MAE|MSE|loss|score|average|mean|standard deviation)\b/i
  const interpretation =
    /^(?:这(?:一结果|种现象|些结果)?|上述(?:结果|现象)|该(?:现象|结果)|由此|结果|实验结果)?(?:表明|说明|意味着|提示|证明|反映|可见|可能(?:是|源于|归因于)|体现)|^(?:这|其).*?(?:可能是因为|可能与|有助于|原因在于)|^(?:this|these (?:results|findings)|the results)\s+(?:suggest|show|indicate|imply|may be|can be attributed)/i
  const setup =
    /(?:训练|验证|测试)(?:集|样本|数据|阶段|期|模型)?|划分|样本外|实验设置|随机种子|超参数|学习率|批(?:量|次)大小|迭代次数|交叉验证|数据预处理|采样比例|(?:train(?:ing|ed)?|test(?:ing|ed)?|validation|split|hyperparameters?|learning rate|batch size|random seed|epochs?|cross-validation)\b/i
  const purpose =
    /^(?:为了?|旨在|目的(?:是|在于)|本[文研究]+(?:旨在|拟)|to (?:test|evaluate|assess|investigate|examine|verify|validate)|in order to)/i
  const schemeRx = /(?:方案|实验组|组别|scheme\s+|panel\s+|condition\s+)\s*([A-Za-z]|\d+)(?![a-z0-9])/gi
  const refRx = /(?:\btable|表格?)\s*([a-z]?\d+(?:[.-]\d+)*[a-z]?|[IVX]+)(?![a-z0-9])/gi
  const distinct = (a) => [...new Set(a)]
  const codes = (s, rx) => distinct([...s.matchAll(rx)].map((m) => m[1].toUpperCase()))
  const stripScope = (s) =>
    s
      .replace(schemeRx, ' ')
      .replace(refRx, ' ')
      .replace(/(?:\bfig(?:ure)?\.?|图)\s*\d+[a-z]?/gi, ' ')
  const bare = (s) =>
    stripScope(s).replace(
      /(?:19|20)\d{2}\s*年?(?=\s*(?:[-–—~至到]|训练|测试|验证|年|$))|(?:19|20)\d{2}\s*年|\[\d+(?:\s*[-,]\s*\d+)*\]/g,
      ' ',
    )
  const onlyNote =
    /(?:denote[s]? significance|significance levels?|显著性水平|星号(?:表示|代表)|\*+\s*(?:表示|代表|p\s*[<≤=])|values are (?:reported as )?mean|括号(?:内|中)(?:的.*)?(?:为|表示)(?:样本)?标准差)/i
  const definition =
    /(?:定义为|定义如下|用于衡量|用来衡量|用于度量|计算公式|计算方法|is defined as|is used to measure|refers to|measures the)/i
  const status = (kind, reason, score) => ({ kind, reason, score })
  function classify(text, hasMetric = false, hasObject = false) {
    const s = bare(clean(text))
    const metric = hasMetric || measurement.test(s)
    const change = result.test(s)
    const number = /(?<![a-zA-Z0-9])[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?![a-zA-Z\d])/i.test(s)
    const percent = /\d\s*(?:%|个百分点|个点|percentage points?)/i.test(s)
    const measured =
      /(?:达到|为|得分|录得|等于|约为|是|至|=|achieved?\b|reached?\b|of\b|was\b|is\b)\s*(?:约|了|an?\s+)?\s*[-+]?\d/i.test(
        s,
      )
    const setting = setup.test(s)
    if (
      !change &&
      !measured &&
      /^(?:研究方法|实验(?:设计|设置|结果|分析)|结果与讨论|模型介绍|数据来源|研究背景|methods?|experimental (?:design|results)|results and discussion)[:：。.]?$/i.test(
        s,
      )
    )
      return status('skip', '章节标题', 0)
    const explicit =
      change || (metric && number && (measured || percent || hasObject)) || (hasObject && percent && !setting)
    const score =
      (metric ? 3 : 0) +
      (hasObject ? 3 : 0) +
      (number ? 2 : 0) +
      (change ? 3 : 0) +
      (percent ? 2 : 0) +
      (codes(text, refRx).length ? 1 : 0)
    const skip = (why) => status('skip', why, score - 5)
    // Never veto a substantive result merely because it shares a sentence with a method.
    const designOnly =
      /^(?:为(?:了)?(?:进一步)?(?:提高|降低|提升|减少|增加|比较|检验|评估)|旨在|to (?:increase|decrease|improve|reduce|compare)\b)/i.test(
        s,
      ) &&
      !/(?:结果|达到|显著|为\s*\d|[，,].*(?:高于|低于|增加|下降|提高|最优|最高|最低|排名|优于|位列|领先|上升|减少|提升|降低)|\d\s*(?:%|个百分点)|achiev|results?\b)/i.test(
        s,
      )
    if (designOnly) return skip('研究目的')
    if (
      !change &&
      !percent &&
      /(?:loss function (?:of .+ )?is\s*:|损失函数(?:定义)?(?:为|如下)[：:]|correspond to motor loads|采样频率(?:设置)?为)/i.test(
        s,
      ) &&
      !measured
    )
      return skip('实验设计或参数')
    if (
      onlyNote.test(s) &&
      !change &&
      !(metric && hasObject && number) &&
      !/(?:达到|achieved|得分为)/i.test(s)
    )
      return skip('表注或显著性标记')
    if (definition.test(s) && !change && !(hasObject && number) && !/(?:达到|achieved|得分为)/i.test(s))
      return skip('指标定义')
    if (!explicit && !percent && interpretation.test(s)) return status('note', '结果解释', score)
    if (
      !explicit &&
      /^(?:本研究|本文|我们|本实验|we\b|the (?:model|study|experiment))?.*(?:以.{1,60}为(?:基线|基准|参照|对照)|as (?:a |the )?(?:baseline|reference))/i.test(
        s,
      ) &&
      !number
    )
      return skip('比较基线')
    if (purpose.test(s) && !explicit && !percent) return skip('研究目的')
    if (
      setting &&
      !explicit &&
      !(metric && percent) &&
      !/(?:结果|得分|表现|achieved?|performance).{0,24}\d/i.test(s)
    )
      return skip('实验设计或参数')
    if (
      !explicit &&
      !percent &&
      /(?:采用|使用|选取|构建|收集|用于|选用|以此|将.{0,20}作为|评估指标|基准模型|we (?:use|select|adopt|collect)|was used|were used)/i.test(
        s,
      )
    )
      return skip('研究方法')
    if (
      !explicit &&
      !percent &&
      /(?:重要意义|至关重要|面临挑战|研究背景|已有研究|广泛应用|研究现状|近年来|is essential|plays an important role|previous studies)/i.test(
        s,
      )
    )
      return skip('研究背景')
    if (
      !explicit &&
      !number &&
      /(?:见表|如表|结果(?:见|如下|如|列于|所示)|展示了?|给出了?|报告了|列出了?|summariz\w*|shows?|presents?|reports?|listed in)/i.test(
        text,
      ) &&
      !/显著|稳定|不均衡/i.test(s)
    )
      return skip('图表引导')
    if (
      !explicit &&
      !number &&
      /(?:有助于|具有.*优势|体现了|原因可能|可能由于|提供了.*依据|suggests? that|may explain)/i.test(s)
    )
      return status('note', '结果解释', score)
    if (
      !explicit &&
      !number &&
      score < 3 &&
      !/显著|表现|优劣|稳定|差异|效果|更好|更强|达标|一致|significant|stable|differ|robust/i.test(s)
    )
      return skip('背景或说明')
    return status('check', '', score)
  }
  const vocab = (tables) => {
    const names = distinct(tables.flatMap((x) => x.t.cols.map((c) => c.name)))
    const labels = distinct(tables.flatMap((x) => x.t.labels))
    const words = names.map((k) => (Object.hasOwn(aliases, k) ? aliases[k] : [k]))
    const objects = labels.map((k) => [k])
    return (s) => {
      const cleanText = stripScope(s)
      const hits = mentions(cleanText, words)
      const models = mentions(cleanText, objects).filter(
        (x) => !hits.some((y) => x.start < y.end && x.end > y.start),
      )
      return {
        metrics: distinct(hits.map((x) => names[x.i])),
        objects: distinct(models.map((x) => labels[x.i])),
      }
    }
  }
  function create(tables) {
    const lookup = vocab(tables)
    let state = {}
    function next(raw, reset = false, known = null) {
      if (reset) state = {}
      const text = clean(raw),
        schemes = codes(text, schemeRx),
        refs = codes(text, refRx)
      if (
        (schemes.length && schemes[0] !== state.scheme) ||
        (refs.length && refs[0] !== state.ref) ||
        schemes.length > 1 ||
        refs.length > 1
      )
        state = {}
      const { metrics, objects } = known || lookup(text)
      const cls = classify(text, !!metrics.length, !!objects.length)
      const prev = state.age >= 3 ? {} : state
      const design = cls.kind === 'skip' && ['实验设计或参数', '研究目的', '研究方法'].includes(cls.reason)
      const linked =
        /^(?:其|该模型|该方法|这一模型|该指标|这一指标|该值|相比之下|若换算|换算|相对增幅|两者|二者|较|比|提升|提高|降低|下降|it\b|its\b|this (?:method|model|metric))/i.test(
          text,
        )
      const continueScope =
        linked || prev.intro || /^(?:此外|同一|同时|在该|其中|the former|the latter)/i.test(text)
      const scheme = schemes.length === 1 ? schemes[0] : continueScope ? prev.scheme : undefined
      const ref = refs.length === 1 ? refs[0] : continueScope ? prev.ref : undefined
      const out = { ...cls, raw, text, metrics, objects, scheme, ref, schemes, refs }
      if (design || cls.kind === 'note' || schemes.length > 1 || refs.length > 1) {
        state = {}
        return out
      }
      const baseline = objects.find((x) =>
        new RegExp(
          '以\\s*' +
            token(x) +
            '\\s*为(?:基线|基准|参照|对照)|' +
            token(x) +
            '\\s+as (?:the |a )?(?:baseline|reference)',
          'i',
        ).test(text),
      )
      const prior = prev
      const onlyComparator =
        linked &&
        objects.length === 1 &&
        prior.target &&
        objects[0] !== prior.target &&
        new RegExp('(?:较|比|高于|低于|优于|超过)\\s*' + token(objects[0]), 'i').test(text)
      const current = objects.filter((x) => x !== baseline && !onlyComparator)
      let target = current.length === 1 ? current[0] : undefined
      // A report of a point value followed by a delta has one subject and a named comparator.
      if (
        current.length === 2 &&
        !uncertain.test(text) &&
        new RegExp(
          token(current[0]) +
            '[^,，]*\\d\\s*%[,，]\\s*(?:相较于?|相比|比|较)\\s*' +
            token(current[1]) +
            '\\s*(?:提升|提高|下降|降低|增加|减少)',
        ).test(text)
      )
        target = current[0]
      let metric = metrics.length === 1 ? metrics[0] : undefined
      let why = []
      if (
        !current.length &&
        linked &&
        prior.target &&
        !baseline &&
        !/^(?:相比之下|其中|其他|其它|其余|其它模型|其对照)/.test(text)
      ) {
        target = prior.target
        why.push('对象 ' + target)
      }
      if (
        !metrics.length &&
        prior.metric &&
        (linked || /该指标|这一指标|该值/.test(text)) &&
        !measurement.test(text)
      ) {
        metric = prior.metric
        why.push('指标 ' + metric)
      }
      let base = baseline
      if (
        !base &&
        prior.base &&
        (linked ||
          /该指标|这一指标|该值/.test(text) ||
          (prior.declared &&
            current.length === 1 &&
            metrics.length === 1 &&
            (!prior.metric || metric === prior.metric))) &&
        current.length <= 1 &&
        target !== prior.base &&
        !/较|比|高于|低于|相对于|参照|基准|基线|compared|versus|相对\s+[A-Za-z]/i.test(text)
      ) {
        base = prior.base
        why.push('基线 ' + base)
      }
      if (cls.kind === 'check' && target && metric && why.length) {
        let line = text
        if (!metrics.length)
          line = /该指标|这一指标|该值/.test(line)
            ? line.replace(/该指标|这一指标|该值/, metric)
            : metric + ' ' + line
        if (!current.length) line = target + ' ' + line
        const relative = text.match(
          /^(?:若)?(?:换算(?:成|为))?相对增幅[，,]?(?:则)?(?:约)?为\s*(\d+(?:\.\d+)?)\s*%[。.]?$/,
        )
        if (relative && base && prior.increase)
          line = target + ' 的 ' + metric + ' 比 ' + base + ' 提高 ' + relative[1] + '%'
        else if (base && !baseline && /提高|提升|降低|下降|增加|减少/.test(text))
          line = '与 ' + base + ' 相比，' + line
        out.resolved = line
        out.context = why.join('、') + ' · ' + (prior.source || '')
      }
      if (cls.kind === 'check' && !objects.length && prior.pair && /^([两二]者)(?:之间)?的?差距/.test(text)) {
        out.pair = prior.pair
        out.context = prior.source
      }
      if (!schemes.length && scheme && prior.scope) out.scope = prior.scope
      if (!refs.length && ref && prior.scope) out.scope = prior.scope
      state = {
        target,
        base,
        metric,
        ref,
        scheme,
        declared: cls.reason === '比较基线',
        intro: cls.reason === '图表引导',
        source: raw,
        age: why.length || (!refs.length && !schemes.length && (scheme || ref)) ? (prev.age || 0) + 1 : 0,
        scope: schemes.length || refs.length ? raw : prior.scope,
        increase: /提升|提高|增加/.test(text) && !/没有|未|并非|不/.test(text),
        pair:
          current.length === 2 && metric && /分列前两位|分列第一和第二/.test(text)
            ? { models: current, metric }
            : null,
      }
      if (uncertain.test(text) && !baseline) state = {}
      if (!target && !base && !metric && !state.pair && !refs.length && !schemes.length) state = {}
      if (cls.kind === 'skip' && !base && !refs.length && !schemes.length) state = {}
      return out
    }
    return next
  }
  function note(raw) {
    return {
      original: raw,
      status: 'note',
      subject: '结果解释',
      detail: '这句话解释实验意义或原因，现有数值无法单独验证。',
    }
  }
  function hold(raw, detail) {
    return { original: raw, status: 'review', subject: '需核实原句', detail }
  }
  function scripted(t, info, selected = -1) {
    const s = stripScope(info.resolved || info.text).trim()
    const original = info.raw
    const attach = (rows) => rows.map((r) => ({ ...r, original, context: info.context || info.scope }))
    if (info.kind === 'note') return [note(original)]
    const safe =
      !uncertain.test(s) &&
      !/(?:仅|其中|子集|部分|之中|在.+中|之一|前者|后者|约为|并非|未能|并列|among\b)/i.test(s)
    const column = info.metrics.length === 1 && t.cols.find((c) => c.name === info.metrics[0])
    const ordinal = s.match(
      /(?:排名|位列|排在|名列|位居|居)\s*第?\s*([一二三四五六七八九十]|[1-9]\d*)\s*(?:名|位)?[。.]?$/,
    )
    if (
      ordinal &&
      safe &&
      column &&
      info.objects.length === 1 &&
      !/[,，]|%|\d+\.\d+|(?:按|从).*到/.test(s.replace(column.head, ''))
    ) {
      const label = info.objects[0],
        index = t.labels.indexOf(label)
      const lower = ['Loss', 'MAE', 'MSE', 'RMSE'].includes(column.name)
      if (
        t.incomplete ||
        t.excluded ||
        index < 0 ||
        t.labels.length < 2 ||
        (!lower && !column.isRate && column.name !== 'R²')
      )
        return [hold(original, '需要完整排名范围和明确的指标优劣方向。')]
      const rank = Number(ordinal[1]) || ' 一二三四五六七八九十'.indexOf(ordinal[1])
      const actual = column.nums[index]
      const ahead = column.nums.filter((v) => (lower ? v < actual : v > actual))
      if (new Set(ahead).size !== ahead.length || column.nums.filter((v) => v === actual).length > 1)
        return [hold(original, '存在影响名次的并列，请核实排名口径。')]
      return attach([
        {
          status: ahead.length + 1 === rank ? 'ok' : 'diff',
          subject: label + ' · ' + column.name,
          detail:
            '原文第 ' +
            rank +
            ' 名，表中第 ' +
            (ahead.length + 1) +
            ' 名（' +
            display(column, actual) +
            '）。',
        },
      ])
    }
    const gap = s.match(/(?:相差|差距|差值)(?:为|是|了)?\s*(\d+(?:\.\d+)?)\s*(个百分点|个点|%)?[。.]?$/)
    if (
      gap &&
      column &&
      info.objects.length === 2 &&
      safe &&
      !/[,，]|提升|提高|降低|下降|增长|高于|低于|(?:差值|差距).*(?:差值|差距)|\d\s*%.*相差/.test(s)
    ) {
      const [i, j] = info.objects.map((n) => t.labels.indexOf(n))
      if (i >= 0 && j >= 0) {
        if (column.percent ? !/^(?:个百分点|个点)$/.test(gap[2]) : gap[2] || column.unit)
          return [hold(original, '请核实差值的单位，比例指标的绝对差应写成百分点。')]
        const value = Math.abs(column.nums[i] - column.nums[j])
        return attach([
          {
            status: closeAtPrecision(value, gap[1]) ? 'ok' : 'diff',
            subject: info.objects.join(' 与 ') + ' · ' + column.name,
            detail:
              display(column, column.nums[i]) +
              ' 与 ' +
              display(column, column.nums[j]) +
              ' 实际相差 ' +
              fmt(value) +
              (column.percent ? ' 个百分点' : '') +
              '。',
          },
        ])
      }
    }
    if (info.pair && !t.incomplete && !t.excluded) {
      const m = s.match(/^[两二]者(?:之间)?的?差距(?:为|是)\s*(\d+(?:\.\d+)?)\s*个百分点[。.]?$/)
      const col = t.cols.find((c) => c.name === info.pair.metric)
      const [i, j] = info.pair.models.map((n) => t.labels.indexOf(n))
      if (m && col?.percent && i >= 0 && j >= 0) {
        const diff = Math.abs(col.nums[i] - col.nums[j])
        return attach([
          {
            status: closeAtPrecision(diff, m[1]) ? 'ok' : 'diff',
            subject: info.pair.models.join(' 与 ') + ' · ' + col.name,
            detail: '两者实际相差 ' + fmt(diff) + ' 个百分点，原文为 ' + m[1] + ' 个百分点。',
          },
        ])
      }
    }
    if (
      info.metrics.length === 1 &&
      info.objects.length === 2 &&
      /分列前两位[。.]?$/.test(s) &&
      !t.incomplete &&
      !t.excluded &&
      safe
    ) {
      const c = t.cols.find((c) => c.name === info.metrics[0])
      if (c && c.isRate && info.objects.every((n) => t.labels.includes(n))) {
        const order = t.labels.map((n, i) => [n, c.nums[i]]).sort((a, b) => b[1] - a[1])
        if (order[0][1] === order[1][1] || order[1][1] === order[2]?.[1])
          return [hold(original, '前两名存在并列，需确认排名口径。')]
        return attach([
          {
            status: info.objects.every((n, i) => order[i][0] === n) ? 'ok' : 'diff',
            subject: c.name + ' · 前两名',
            detail:
              order
                .slice(0, 2)
                .map(([n, v]) => n + ' ' + display(c, v))
                .join('，') + '。',
          },
        ])
      }
    }
    const change = s.match(
      /^(.+?\d\s*[%％])[,，]\s*(?:相较于?|相比|比|较)\s*(.+?)\s*(提升|提高|下降|降低|增加|减少)(了?\s*\d+(?:\.\d+)?\s*(?:%|个百分点))[。.]?$/,
    )
    if (change && !uncertain.test(s)) {
      const first = audit(t, change[1], selected)
      const who = mentions(
        change[1],
        t.labels.map((x) => [x]),
      )
      const metric = mentions(
        change[1],
        t.cols.map((c) => aliases[c.name] || [c.name]),
      )
      if (first.length === 1 && who.length === 1 && metric.length === 1 && t.labels.includes(change[2])) {
        const statement =
          t.labels[who[0].i] +
          ' 的 ' +
          t.cols[metric[0].i].name +
          ' 比 ' +
          change[2] +
          ' ' +
          change[3] +
          change[4]
        return attach([...first, ...audit(t, statement)])
      }
    }
    if (info.resolved) return attach(audit(t, s, selected))
    if (info.schemes.length && s.replace(/[。！？!?]/g, '').trim()) return attach(audit(t, s, selected))
    return null
  }
  function read(tables, text, selected = -1, force = new Set()) {
    if (!text.trim()) throw Error('请上传或粘贴分析文字。')
    if (text.length > 60000) throw Error('请选取需要核对的段落，最多 60,000 字。')
    const next = create(tables),
      rows = [],
      skipped = []
    let index = 0
    for (const paragraph of text.split(/\n\s*\n/)) {
      let start = true
      for (const line of semantic
        .split(paragraph)
        .flatMap((s) => s.split(/[；;]/))
        .map((s) => s.trim())
        .filter(Boolean)) {
        if (++index > 500) throw Error('请提供 1 至 500 句结论。')
        const info = next(line, start)
        start = false
        if (info.kind === 'skip' && !force.has(index)) {
          skipped.push({ index, original: line, reason: info.reason })
          continue
        }
        if (info.kind === 'note') {
          rows.push(note(line))
          continue
        }
        let pool = tables
        if (info.ref && tables.some((x) => x.ref)) pool = pool.filter((x) => x.ref === info.ref)
        if (info.scheme && tables.some((x) => x.panel))
          pool = pool.filter((x) => x.panel?.toUpperCase() === info.scheme)
        if (info.refs.length > 1 || info.schemes.length > 1) pool = []
        if (pool.length > 1)
          pool = pool.filter(
            (x) =>
              info.objects.every((n) => x.t.labels.includes(n)) &&
              info.metrics.every((n) => x.t.cols.some((c) => c.name === n)),
          )
        if (pool.length !== 1) {
          rows.push(
            hold(
              line,
              pool.length
                ? '多张表都符合，请在原文指明表号和方案。'
                : '请核对原句的表号、方案及当前选择的数据。',
            ),
          )
          continue
        }
        const tab = pool[0]
        const body = stripScope(info.resolved || line).trim()
        const results =
          scripted(tab.t, info, selected) ||
          audit(tab.t, body.replace(/[。！？!?]/g, '').trim() ? body : line, selected)
        for (const r of results)
          rows.push({
            ...r,
            original: line,
            table: tab.id,
            location: tab.title,
            context: r.context || info.scope,
          })
      }
    }
    if (!index) throw Error('请提供待核对的分析文字。')
    return { rows, skipped }
  }
  return { classify, create, read, scripted, note }
})()
