/**
 * dsh-cost-meter host half.
 *
 * Registers the `costUsage` session projection with prices resolved from:
 *   1. the built-in CNY list price (see lib/core.js);
 *   2. the official pricing page, fetched as Markdown at plugin load when
 *      `autoRefreshPrices` is on;
 *   3. per-model `prices` overrides in this row's config.
 *
 * Config fields are edited in the Plugin Manager's plugin row editor. Search
 * billing mode (`searchProvider`) selects how per-request search fees are
 * applied: `auto` detects legacy Messages search per call, `search-api` always
 * charges, `legacy` never charges.
 *
 * This module only wires the side effects; the pure pricing/state logic lives in
 * ./lib/core.js so it can be verified without DSH's loader.
 */

import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_FETCH_PRICE,
  DEFAULT_HOLIDAYS,
  DEFAULT_SEARCH_PRICE,
  createDefinition,
  mergePrices,
  parsePricingText,
} from './lib/core.js'

export { parsePricingText }

export const name = 'dsh-cost-meter'
export const inject = ['sessionProjections']

export const Config = z.object({
  autoRefreshPrices: z.boolean().default(true),
  pricingUrl: z.string().default('https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md'),
  prices: z.dict(z.object({
    miss: z.number(),
    hit: z.number(),
    output: z.number(),
  })).default({}),
  searchPricePerRequest: z.number().default(-1),
  fetchPricePerRequest: z.number().default(0),
  holidays: z.dict(z.array(z.array(z.number()))).default({}),
})

/** A non-negative configured price wins; a negative value means "follow the fetched page". */
function priceOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

/** Fetch and parse the pricing page; failures return undefined. */
async function fetchPricing(url) {
  if (typeof fetch !== 'function') return undefined
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return undefined
    const text = await response.text()
    const parsed = parsePricingText(text)
    return Object.keys(parsed.models).length > 0 ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Register the `costUsage` projection for this row's configuration; the
 * registration is an effect on this plugin's fiber, so unloading removes it.
 * @param ctx - registrant context carrying the projection registry.
 * @param config - the plugin row's validated configuration.
 */
export async function apply(ctx, config) {
  const options = config ?? {}
  let fetched
  if (options.autoRefreshPrices !== false) {
    fetched = await fetchPricing(options.pricingUrl)
    if (fetched === undefined && ctx.logger !== undefined) {
      ctx.logger.warn('dsh-cost-meter: could not refresh prices from %s; using built-in prices', options.pricingUrl)
    }
  }
  const configuredPrices = options.prices ?? {}
  const settings = {
    models: mergePrices(fetched, configuredPrices),
    searchPerRequest: priceOr(options.searchPricePerRequest, fetched?.searchPerRequest ?? DEFAULT_SEARCH_PRICE),
    fetchPerRequest: priceOr(options.fetchPricePerRequest, fetched?.fetchPerRequest ?? DEFAULT_FETCH_PRICE),
    holidays: { ...DEFAULT_HOLIDAYS, ...(options.holidays ?? {}) },
    pricingSource:
      fetched === undefined
        ? 'built-in'
        : Object.keys(configuredPrices).length > 0
          ? 'official+config'
          : 'official',
  }
  await ctx.sessionProjections.register(createDefinition(settings))
}
