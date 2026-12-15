/**
 * Pure pricing core for dsh-cost-meter: constants, the official-page parser,
 * price merging, and the `costUsage` projection factory. No DSH imports, so the
 * test suite can load it with a plain Node runtime.
 */

/** Built-in peak-hours CNY list price per 1M tokens. Off-peak is half. */
export const DEFAULT_PRICES = {
  'deepseek-flash': { miss: 2, hit: 0.04, output: 8 },
  'deepseek-v4-pro': { miss: 9.0, hit: 0.3, output: 27.0 },
}

/** Retired or alternate ids that the provider still accepts and bills as Flash. */
export const ALIASES = {
  'deepseek-v4-flash': 'deepseek-flash',
  'deepseek-v4-flash-vision-exp': 'deepseek-flash',
}

export const DEFAULT_SEARCH_PRICE = 0.005
export const DEFAULT_FETCH_PRICE = 0

/** Built-in Chinese public-holiday ranges, inclusive, as [month, firstDay, lastDay]. */
export const DEFAULT_HOLIDAYS = {
  2026: [
    [1, 1, 3],
    [2, 15, 23],
    [4, 4, 6],
    [5, 1, 5],
    [6, 19, 21],
    [9, 25, 27],
    [10, 1, 7],
  ],
  2027: [
    [1, 1, 3],
    [2, 5, 13],
    [4, 3, 5],
    [5, 1, 5],
    [6, 9, 9],
    [9, 15, 15],
    [10, 1, 7],
  ],
}

/** Identity schema: the registry only parses our own plain-JSON state and view. */
const passthrough = { parse: (value) => value }

function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function positive(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

/** Parse a number out of table text such as `0.02元` or `1,000`. */
function numberIn(text) {
  const match = /-?\d[\d,]*(?:\.\d+)?/.exec(String(text ?? ''))
  return match === null ? undefined : Number(match[0].replace(/,/g, ''))
}

/**
 * Parse the official pricing page's Markdown table into CNY list prices.
 * @param text - Markdown fetched from the pricing page.
 * @returns `{ models, searchPerRequest, fetchPerRequest }`.
 */
export function parsePricingText(text) {
  const models = {}
  let searchPerRequest
  let fetchPerRequest
  const lines = String(text ?? '').split('\n')
  let columns = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line.startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (columns.length === 0 && cells.some((cell) => /deepseek-flash/i.test(cell))) {
      cells.forEach((cell, index) => {
        const match = /deepseek-[a-z0-9.-]+/i.exec(cell)
        if (match !== null) columns.push({ index, model: match[0].toLowerCase() })
      })
      continue
    }
    if (columns.length > 0 && /价格/.test(cells[0] ?? '')) {
      const kindCell = cells.find((cell) => /缓存命中|缓存未命中|输出/.test(cell)) ?? ''
      const kind = /缓存命中/.test(kindCell) ? 'hit' : /缓存未命中/.test(kindCell) ? 'miss' : /输出/.test(kindCell) ? 'output' : undefined
      const periodCell = cells.find((cell) => /高峰|空闲/.test(cell)) ?? ''
      const period = /高峰/.test(periodCell) ? 'peak' : /空闲/.test(periodCell) ? 'off' : undefined
      if (kind === undefined || period === undefined) continue
      for (let position = 0; position < columns.length; position += 1) {
        const column = columns[position]
        const value = numberIn(cells[cells.length - columns.length + position])
        if (value === undefined) continue
        const row = models[column.model] ?? { miss: 0, hit: 0, output: 0 }
        if (period === 'peak') row[kind] = value
        models[column.model] = row
      }
      continue
    }
    if (/Search API/.test(line)) {
      const value = numberIn(cells[cells.length - 1])
      if (value !== undefined && value > 0) searchPerRequest = value / 1000
    }
    if (/Fetch API/.test(line) && !/Search/.test(line)) {
      const value = numberIn(cells[cells.length - 1])
      if (value !== undefined && value > 0) fetchPerRequest = value / 1000
    }
  }
  return { models, searchPerRequest, fetchPerRequest }
}

/** Merge built-in, fetched, and configured prices (later layers win per field). */
export function mergePrices(fetched, configured) {
  const models = {}
  for (const [model, price] of Object.entries(DEFAULT_PRICES)) models[model] = { ...price }
  if (fetched !== undefined) {
    for (const [model, price] of Object.entries(fetched.models)) {
      models[model] = { ...(models[model] ?? { miss: 0, hit: 0, output: 0 }), ...price }
    }
  }
  for (const [model, price] of Object.entries(configured ?? {})) {
    if (price === null || typeof price !== 'object') continue
    const base = models[model] ?? { miss: 0, hit: 0, output: 0 }
    models[model] = {
      miss: positive(price.miss, base.miss),
      hit: positive(price.hit, base.hit),
      output: positive(price.output, base.output),
    }
  }
  return models
}

/** Short stable hash for the settings fingerprint (cache-busting stateVersion). */
export function fingerprint(value) {
  const text = JSON.stringify(value)
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) | 0
  return Math.abs(hash) % 900
}

/**
 * Build the projection definition for one resolved settings snapshot.
 * @param settings - `{ models, searchPerRequest, fetchPerRequest, holidays, searchProvider, pricingSource }`.
 */
export function createDefinition(settings) {
  const VIEWS = new WeakMap()

  function emptyState() {
    return {
      route: null,
      cost: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      unpricedTokens: 0,
      models: {},
      turns: {},
      tools: {
        searchRequests: 0,
        searchCost: 0,
        fetchCalls: 0,
        fetchCost: 0,
        legacySearchRequests: 0,
        titleRequests: 0,
      },
      pendingCalls: {},
    }
  }

  function priceFor(model) {
    if (typeof model !== 'string') return undefined
    const id = ALIASES[model] ?? model
    return settings.models[id]
  }

  function isHoliday(year, month, day) {
    const ranges = settings.holidays[year]
    if (ranges === undefined) return false
    return ranges.some(([m, from, to]) => month === m && day >= from && day <= to)
  }

  function isPeak(timeMs) {
    if (typeof timeMs !== 'number' || !Number.isFinite(timeMs)) return true
    const beijing = new Date(timeMs + 8 * 3600 * 1000)
    const day = beijing.getUTCDay()
    if (day === 0 || day === 6) return false
    if (isHoliday(beijing.getUTCFullYear(), beijing.getUTCMonth() + 1, beijing.getUTCDate())) return false
    const hour = beijing.getUTCHours()
    return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
  }

  function viewOf(state) {
    let view = VIEWS.get(state)
    if (view !== undefined) return view
    view = {
      currency: 'CNY',
      cost: state.cost,
      inputTokens: state.inputTokens,
      cacheReadTokens: state.cacheReadTokens,
      cacheWriteTokens: state.cacheWriteTokens,
      outputTokens: state.outputTokens,
      unpricedTokens: state.unpricedTokens,
      models: Object.values(state.models)
        .map((row) => ({ ...row }))
        .sort((a, b) => b.cost - a.cost || String(a.model).localeCompare(String(b.model))),
      turns: Object.values(state.turns)
        .map((row) => ({ ...row }))
        .sort((a, b) => a.turn - b.turn),
      tools: { ...state.tools },
      searchPricePerRequest: settings.searchPerRequest,
      pricingSource: settings.pricingSource,
    }
    VIEWS.set(state, view)
    return view
  }

  function emptyTurn(turn) {
    return {
      turn,
      cost: 0,
      modelCost: 0,
      toolCost: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      searchRequests: 0,
      fetchCalls: 0,
      models: [],
    }
  }

  function applyUsage(state, event) {
    const usage = event.data?.usage
    if (usage === undefined || usage === null || typeof usage !== 'object') return state
    const inputTokens = count(usage.inputTokens)
    const cacheReadTokens = count(usage.cacheReadTokens)
    const cacheWriteTokens = count(usage.cacheWriteTokens)
    const outputTokens = count(usage.outputTokens)
    const billed = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
    if (billed === 0) return state

    const model = typeof state.route?.model === 'string' ? state.route.model : undefined
    const provider = typeof state.route?.provider === 'string' ? state.route.provider : ''
    const price = priceFor(model)
    const factor = isPeak(event.time) ? 1 : 0.5
    const turn = typeof event.data?.turn === 'number' ? event.data.turn : -1
    const key = model ?? 'unknown'

    const previous = state.models[key] ?? {
      provider,
      model: key,
      cost: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
    }
    const modelRow = {
      provider: previous.provider || provider,
      model: previous.model,
      cost: previous.cost,
      inputTokens: previous.inputTokens + inputTokens,
      cacheReadTokens: previous.cacheReadTokens + cacheReadTokens,
      cacheWriteTokens: previous.cacheWriteTokens + cacheWriteTokens,
      outputTokens: previous.outputTokens + outputTokens,
    }

    const turnRow = { ...(state.turns[turn] ?? emptyTurn(turn)) }
    turnRow.inputTokens += inputTokens
    turnRow.cacheReadTokens += cacheReadTokens
    turnRow.cacheWriteTokens += cacheWriteTokens
    turnRow.outputTokens += outputTokens
    if (!turnRow.models.includes(key)) turnRow.models = [...turnRow.models, key]

    let cost = state.cost
    let unpricedTokens = state.unpricedTokens
    if (price === undefined) {
      unpricedTokens += billed
    } else {
      const attempt =
        ((inputTokens * price.miss +
          cacheReadTokens * price.hit +
          cacheWriteTokens * price.miss +
          outputTokens * price.output) /
          1e6) *
        factor
      cost += attempt
      modelRow.cost += attempt
      turnRow.modelCost += attempt
      turnRow.cost += attempt
    }

    return {
      ...state,
      route: state.route,
      cost,
      inputTokens: state.inputTokens + inputTokens,
      cacheReadTokens: state.cacheReadTokens + cacheReadTokens,
      cacheWriteTokens: state.cacheWriteTokens + cacheWriteTokens,
      outputTokens: state.outputTokens + outputTokens,
      unpricedTokens,
      models: { ...state.models, [key]: modelRow },
      turns: { ...state.turns, [turn]: turnRow },
    }
  }

  function searchQueries(args) {
    if (typeof args !== 'string') return 1
    let parsed
    try { parsed = JSON.parse(args) } catch { return 1 }
    const list = parsed && Array.isArray(parsed.queries) ? parsed.queries : []
    const unique = []
    for (const query of list) {
      if (typeof query !== 'string') continue
      const text = query.trim()
      if (text === '' || unique.includes(text)) continue
      unique.push(text)
    }
    return unique.length > 0 ? unique.length : 1
  }

  function applyToolCall(state, event) {
    const name = event.data?.name
    const turn = typeof event.data?.turn === 'number' ? event.data.turn : -1
    const callId = event.data?.callId
    if (typeof callId !== 'string') return state
    if (name === 'web_search') {
      const requests = searchQueries(event.data?.arguments)
      return {
        ...state,
        pendingCalls: {
          ...state.pendingCalls,
          [callId]: { kind: 'search', turn, requests, legacyAtCall: state.tools.legacySearchRequests },
        },
      }
    }
    if (name === 'web_fetch') {
      return { ...state, pendingCalls: { ...state.pendingCalls, [callId]: { kind: 'fetch', turn, requests: 1 } } }
    }
    return state
  }

  function applyToolResult(state, event) {
    const callId =
      event.data?.callId ??
      event.data?.message?.callId ??
      event.data?.message?.toolCallId ??
      event.data?.message?.source?.callId
    if (typeof callId !== 'string') return state
    const pending = state.pendingCalls[callId]
    if (pending === undefined) return state
    const failed = event.data?.message?.isError === true || event.data?.error !== undefined
    const pendingCalls = { ...state.pendingCalls }
    delete pendingCalls[callId]
    if (failed) return { ...state, pendingCalls }

    const turn = pending.turn
    const turnRow = { ...(state.turns[turn] ?? emptyTurn(turn)) }
    const tools = { ...state.tools }
    let cost = state.cost

    if (pending.kind === 'search') {
      // Legacy Messages search runs through a separate model call whose usage
      // DSH does not record; it is never billed the per-request Search API price.
      const legacyUsed = state.tools.legacySearchRequests > (pending.legacyAtCall ?? 0)
      if (!legacyUsed) {
        const charge = pending.requests * settings.searchPerRequest
        tools.searchRequests += pending.requests
        tools.searchCost += charge
        cost += charge
        turnRow.searchRequests += pending.requests
        turnRow.toolCost += charge
        turnRow.cost += charge
      }
    } else if (pending.kind === 'fetch') {
      tools.fetchCalls += 1
      const charge = settings.fetchPerRequest
      if (charge > 0) {
        tools.fetchCost += charge
        cost += charge
        turnRow.toolCost += charge
        turnRow.cost += charge
      }
      turnRow.fetchCalls += 1
    }

    return { ...state, cost, tools, turns: { ...state.turns, [turn]: turnRow }, pendingCalls }
  }

  function countNote(state, key) {
    return { ...state, tools: { ...state.tools, [key]: state.tools[key] + 1 } }
  }

  return {
    key: 'costUsage',
    stateVersion: 5 + fingerprint(settings),
    stateSchema: passthrough,
    init: () => emptyState(),
    apply(state, event) {
      switch (event.type) {
        case 'request/header': {
          const config = event.data?.header?.config
          if (config === undefined || config === null) return state
          if (typeof config.provider !== 'string' || typeof config.model !== 'string') return state
          return { ...state, route: { provider: config.provider, model: config.model } }
        }
        case 'request/context': {
          const provider = event.data?.provider
          const model = event.data?.model
          if (typeof provider !== 'string' || typeof model !== 'string') return state
          return { ...state, route: { provider, model } }
        }
        case 'assistant/message':
          return applyUsage(state, event)
        case 'tool/call':
          return applyToolCall(state, event)
        case 'tool/result':
          return applyToolResult(state, event)
        case 'web/deepseek-search-llm-request':
          return countNote(state, 'legacySearchRequests')
        case 'session/title-llm-request':
          return countNote(state, 'titleRequests')
        default:
          return state
      }
    },
    wire: {
      viewSchema: passthrough,
      view: viewOf,
    },
  }
}
