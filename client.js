/**
 * dsh-cost-meter client half.
 *
 * Two registrations over the host `costUsage` projection:
 *   - `conversation.composer.dock` (id `cost`, order 2): whole-session cost,
 *     click for the per-model breakdown;
 *   - `conversation.chat.turnTail` (id `cost`, order 10): that Turn's cost,
 *     rendered before the completed-Turn action row.
 *
 * The host owns pricing (CNY, official peak/off-peak list price and Chinese
 * public holidays); this half only formats wire values.
 */
window.__ModuleLoader__.load({
  id: 'dsh-cost-meter',
  factory(require) {
    const React = require('react')
    let createPortal = null
    try {
      createPortal = require('react-dom').createPortal
    } catch {
      createPortal = null
    }
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    /** Active language, read at render time (the shell syncs <html lang> after boot). */
    function isZh() {
      if (typeof document === 'undefined') return false
      const tag = String(document.documentElement.lang || '') ||
        (typeof navigator !== 'undefined' ? String(navigator.language || '') : '')
      return tag.toLowerCase().startsWith('zh')
    }

    const LABELS = {
      zh: {
        cost: '费用',
        title: '会话费用',
        turn: '本轮费用',
        input: '未缓存输入',
        cacheRead: '缓存命中',
        cacheWrite: '缓存写入',
        output: '输出',
        unpriced: '未定价 token',
        searchApi: '搜索 API',
        unmetered: '旧版搜索/标题（无用量）',
        legacySearchLabel: '旧版搜索',
        titleLabel: '标题',
        includesSearch: '含搜索',
        times: '次',
        settingsTitle: '费用计量',
        settingsProviderLabel: 'DSH 搜索提供方',
        settingsSearchApi: 'Search API（按次计费）',
        settingsLegacy: '旧版搜索（按 token 计费）',
        settingsAuto: '自动',
        settingsCurrent: '当前',
        settingsSummary: '搜索提供方',
        settingsSaving: '保存中…',
        settingsFailed: '保存失败，请重试',
        settingsNote: '写入 DSH 的 web 配置；保存后立即生效。',
        note: '按 DeepSeek 官方价（人民币，高峰/空闲）估算，搜索按次计费',
      },
      en: {
        cost: 'Cost',
        title: 'Session cost',
        turn: 'Turn cost',
        input: 'Input (miss)',
        cacheRead: 'Cache hit',
        cacheWrite: 'Cache write',
        output: 'Output',
        unpriced: 'Unpriced tokens',
        searchApi: 'Search API',
        unmetered: 'Legacy search/titles (no usage)',
        legacySearchLabel: 'legacy searches',
        titleLabel: 'titles',
        includesSearch: 'incl. search',
        times: 'calls',
        settingsTitle: 'Cost meter',
        settingsProviderLabel: 'DSH search provider',
        settingsSearchApi: 'Search API (per request)',
        settingsLegacy: 'Legacy search (token-billed)',
        settingsAuto: 'Automatic',
        settingsCurrent: 'Current',
        settingsSummary: 'Search provider',
        settingsSaving: 'Saving…',
        settingsFailed: 'Save failed; try again',
        settingsNote: 'Writes DSH’s web config; applies immediately.',
        note: 'Estimated from the DeepSeek list price (CNY, peak/off-peak); searches billed per request',
      },
    }

    function labels(zh) {
      return zh ? LABELS.zh : LABELS.en
    }

    /** Translated labels from the DSH locale seat; fallback keeps render-time detection. */
    function labelsFromT(t) {
      const out = {}
      for (const key of Object.keys(LABELS.zh)) out[key] = t(key)
      return out
    }

    const SYMBOL = '¥'

    function money(value) {
      const cny = typeof value === 'number' && Number.isFinite(value) ? value : 0
      if (cny > 0 && cny < 0.000001) return '<' + SYMBOL + '0.000001'
      if (cny >= 1) return SYMBOL + cny.toFixed(2)
      if (cny >= 0.01) return SYMBOL + cny.toFixed(4)
      return SYMBOL + cny.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
    }

    function tokens(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
      if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M'
      if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K'
      return String(n)
    }

    /** Turn number from the TurnLocation the Chat tail passes, tolerant of shape. */
    function turnNumberOf(turn) {
      if (typeof turn === 'number' && Number.isFinite(turn)) return turn
      if (turn !== null && typeof turn === 'object') {
        for (const field of ['turn', 'index', 'number', 'id']) {
          const value = turn[field]
          if (typeof value === 'number' && Number.isFinite(value)) return value
        }
      }
      return undefined
    }

    const pillStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
      padding: '0 2px',
      border: 0,
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: 12,
      lineHeight: '20px',
      opacity: 0.85,
      cursor: 'pointer',
    }

    const panelStyle = {
      zIndex: 1000,
      minWidth: 230,
      maxWidth: 320,
      padding: '10px 12px',
      borderRadius: 10,
      background: '#1f2430',
      color: '#e9edf5',
      border: '1px solid rgba(255,255,255,0.16)',
      boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
      fontSize: 12,
      lineHeight: '18px',
      textAlign: 'left',
    }

    const rowStyle = { display: 'flex', justifyContent: 'space-between', gap: 12 }
    const mutedStyle = { opacity: 0.65 }

    function Line({ label, value, muted }) {
      return h(
        'div',
        { style: { ...rowStyle, ...(muted ? mutedStyle : null) } },
        h('span', null, label),
        h('span', null, value),
      )
    }

    function CostPill(props) {
      const L = props.t ? labelsFromT(props.t) : labels(isZh())
      const data = props.useProjection ? props.useProjection('costUsage') : undefined
      const [open, setOpen] = useState(false)
      const [position, setPosition] = useState(null)
      const buttonRef = useRef(null)
      const panelRef = useRef(null)

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          const target = event.target
          if (panelRef.current && panelRef.current.contains(target)) return
          if (buttonRef.current && buttonRef.current.contains(target)) return
          setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      const models = data && Array.isArray(data.models) ? data.models : []
      const summary = useMemo(() => {
        if (!data) return null
        return {
          cost: typeof data.cost === 'number' ? data.cost : 0,
          unpriced: typeof data.unpricedTokens === 'number' ? data.unpricedTokens : 0,
        }
      }, [data])

      if (!summary) return null
      if (summary.cost === 0 && summary.unpriced === 0) return null

      const openPanel = () => {
        const rect = buttonRef.current ? buttonRef.current.getBoundingClientRect() : null
        if (rect && typeof window !== 'undefined') {
          setPosition({
            left: Math.max(8, Math.min(rect.left, window.innerWidth - 340)),
            bottom: window.innerHeight - rect.top + 8,
          })
        }
        setOpen(!open)
      }

      const label = summary.cost > 0 ? money(summary.cost) : L.unpriced
      const title = L.cost + ' ' + label

      const panel = h(
        'div',
        {
          ref: panelRef,
          style: createPortal
            ? { ...panelStyle, position: 'fixed', ...(position || {}) }
            : { ...panelStyle, position: 'absolute', bottom: '100%', right: 0 },
          role: 'dialog',
          'aria-label': L.title,
        },
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', fontWeight: 600, marginBottom: 6 } },
          h('span', null, L.title),
          h('span', null, money(summary.cost)),
        ),
        models.map((row) =>
          h(
            'div',
            { key: row.model, style: { marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.1)' } },
            h(
              'div',
              { style: { display: 'flex', justifyContent: 'space-between', gap: 12 } },
              h('span', null, row.model),
              h('span', null, money(row.cost)),
            ),
            h(Line, { label: L.input, value: tokens(row.inputTokens), muted: true }),
            h(Line, { label: L.cacheRead, value: tokens(row.cacheReadTokens), muted: true }),
            h(Line, { label: L.cacheWrite, value: tokens(row.cacheWriteTokens), muted: true }),
            h(Line, { label: L.output, value: tokens(row.outputTokens), muted: true }),
          ),
        ),
        summary.unpriced > 0 && h(Line, { label: L.unpriced, value: tokens(summary.unpriced), muted: true }),
        data && data.tools && (data.tools.searchRequests > 0 || data.tools.legacySearchRequests > 0 || data.tools.titleRequests > 0) &&
          h(
            'div',
            { style: { marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.1)' } },
            data.tools.searchRequests > 0 &&
              h(Line, {
                label: L.searchApi,
                value: data.tools.searchRequests + ' ' + L.times + ' · ' + money(data.tools.searchCost),
              }),
            (data.tools.legacySearchRequests > 0 || data.tools.titleRequests > 0) &&
              h(Line, {
                label: L.unmetered,
                value:
                  L.legacySearchLabel + ' ' + data.tools.legacySearchRequests + ' · ' +
                  L.titleLabel + ' ' + data.tools.titleRequests,
                muted: true,
              }),
          ),
        h('div', { style: { ...mutedStyle, marginTop: 8, fontSize: 11 } }, L.note),
      )

      return h(
        'span',
        { style: { position: 'relative', display: 'inline-flex' }, 'data-composer-stat': 'cost' },
        h(
          'button',
          {
            ref: buttonRef,
            type: 'button',
            style: pillStyle,
            title,
            'aria-label': title,
            'aria-haspopup': 'dialog',
            'aria-expanded': open,
            onClick: openPanel,
          },
          h('span', { style: mutedStyle }, L.cost),
          h('span', null, label),
        ),
        open && (createPortal ? createPortal(panel, document.body) : panel),
      )
    }

    function TurnCost(props) {
      const L = props.t ? labelsFromT(props.t) : labels(isZh())
      const data = props.useProjection ? props.useProjection('costUsage') : undefined
      const turn = turnNumberOf(props.turn)
      const row = data && Array.isArray(data.turns) && turn !== undefined
        ? data.turns.find((entry) => entry.turn === turn)
        : undefined
      if (!row || (row.cost === 0 && row.inputTokens === 0 && row.outputTokens === 0)) return null
      const search = typeof row.searchRequests === 'number' ? row.searchRequests : 0
      return h(
        'div',
        {
          style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'baseline', gap: 6, fontSize: 12, opacity: 0.7, padding: '2px 0' },
          'data-turn-cost': String(turn),
        },
        h('span', null, L.turn),
        h('span', null, money(row.cost)),
        search > 0 &&
          h(
            'span',
            { style: { fontSize: 11, opacity: 0.6 }, title: L.includesSearch + ' ' + search + ' ' + L.times },
            '· ' + L.includesSearch + ' ' + search + ' ' + L.times + ' ' + money(row.toolCost || 0),
          ),
      )
    }

    /**
     * Plugins-page card: switch DSH's web search provider. It writes the `web`
     * settings namespace (the same field the shipped web-search page edits), so
     * the provider change applies to the next search.
     */
    function CostSettingsCard(props) {
      const L = props.t ? labelsFromT(props.t) : labels(isZh())
      const snapshot = props.useWeb ? props.useWeb((value) => value) : undefined
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const value = snapshot && snapshot.value && typeof snapshot.value === 'object' ? snapshot.value : {}
      const current = typeof value.searchProvider === 'string' && value.searchProvider !== '' ? value.searchProvider : ''
      // The Plugins page renders one `plugins.item` entry twice: as the card
      // summary and as the full page. The summary must not repeat the controls.
      if (props.view === 'summary') {
        return h('span', null, L.settingsSummary + ': ' + (current || L.settingsAuto))
      }
      const choose = (id) => {
        setBusy(true)
        setFailed(false)
        Promise.resolve(props.applyProvider(id))
          .then((ok) => { setBusy(false); if (ok === false) setFailed(true) })
          .catch(() => { setBusy(false); setFailed(true) })
      }
      const button = (label, id) =>
        h(
          'button',
          {
            key: id || 'auto',
            type: 'button',
            disabled: busy,
            onClick: () => { choose(id) },
            style: {
              padding: '4px 10px',
              borderRadius: 8,
              cursor: busy ? 'default' : 'pointer',
              fontSize: 12,
              border: '1px solid ' + (current === id ? '#4c9aff' : 'rgba(127,127,127,0.45)'),
              background: current === id ? 'rgba(76,154,255,0.18)' : 'transparent',
              color: 'inherit',
            },
          },
          label,
        )
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }, 'data-cost-settings': 'provider' },
        h('div', { style: { opacity: 0.85 } }, L.settingsProviderLabel),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
          button(L.settingsSearchApi, 'deepseek-search-api'),
          button(L.settingsLegacy, 'deepseek-official'),
          button(L.settingsAuto, ''),
        ),
        h('div', { style: { opacity: 0.7 } }, L.settingsCurrent + ': ' + (current || L.settingsAuto)),
        busy && h('div', { style: { opacity: 0.7 } }, L.settingsSaving),
        failed && h('div', { style: { color: '#e06c75' } }, L.settingsFailed),
        h('div', { style: { opacity: 0.55, fontSize: 11 } }, L.settingsNote),
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register('dsh-cost-meter', { zh: LABELS.zh, en: LABELS.en }),
          'dsh-cost-meter: locale',
        )
        const t = ctx.locale.bind('dsh-cost-meter')
        const webForm = ctx.configForms.get('web')
        ctx.effect(
          () =>
            ctx.configForms.whileServed(['web'], () => {
              // Applying twice (e.g. a client module reload that missed its
              // disposer) must not stack a second identical card.
              let existing = false
              try {
                existing = ctx.slots.entries('plugins.item').some((entry) => entry.id === 'cost-meter-settings')
              } catch {
                existing = false
              }
              if (existing) return () => {}
              return ctx.slots.inject('plugins.item', () =>
                ctx.slots.register(
                  {
                    name: 'plugins.item',
                    id: 'cost-meter-settings',
                    order: 30,
                    label: () => t('settingsTitle'),
                    locale: 'dsh-cost-meter',
                    inject: () => ({
                      hooks: { web: webForm },
                      applyProvider: (value) =>
                        value === '' ? webForm.unset('searchProvider') : webForm.set('searchProvider', value),
                    }),
                  },
                  CostSettingsCard,
                ),
              )
            }),
          'dsh-cost-meter: search provider switch',
        )
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            { name: 'conversation.composer.dock', id: 'cost', order: 2, locale: 'dsh-cost-meter' },
            CostPill,
          ),
        )
        ctx.slots.inject('conversation.chat.turnTail', () =>
          ctx.slots.register(
            { name: 'conversation.chat.turnTail', id: 'cost', order: 10, locale: 'dsh-cost-meter' },
            TurnCost,
          ),
        )
      },
    }
  },
})
