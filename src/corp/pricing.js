/**
 * Sell-price control from the corporation docs (optimal-selling-price-market-ta2.md), without the Market-TA.II
 * research. Above market price plus the item's markup limit, sales fall with the square of the markup, so one
 * cycle's sales at a known markup give the markup that sells exactly what is in stock. Pure math, no ns calls.
 */

const MARKET_PRICE = "MP";
const CYCLE_SECONDS = 10;
/**
 * Aims above the sell-everything price, so about two cycles of production stay in stock. In a steady state the
 * stock stops growing and sales equal production, so the buffer costs nothing; it lets demand grow up to 20% in
 * one cycle before the item sells out and the price has to jump.
 */
const PREMIUM = 1.1;
const SOLD_OUT_STOCK_SHARE = 0.01;
const SOLD_OUT_RAISE = 2;
/** Share of market price a discounted item climbs per sold-out cycle, on top of what last cycle's sales already justify. */
const DISCOUNT_RECOVERY = 0.1;
/**
 * A discount stops at this share of the market price. The markup is added to a market price that moves every
 * cycle, so a deep discount set one cycle can turn the price negative the next, and nothing sells at a negative
 * price: the stock then piles up until the warehouse is full and production stops.
 */
const LOWEST_PRICE_SHARE = 1e-9;
/** The floor moves a little every cycle with quality and market price; a markup this close to it counts as at the floor. */
const FLOOR_BAND = 1.05;

/**
 * @typedef {{ markup: number, sold: number, stored: number, produced: number, floor: number }} SalesCycle
 * markup over market price asked last cycle, units sold and produced per second, units left in stock, and the
 * markup that never costs sales
 */

/**
 * @param {SalesCycle} cycle
 * @returns {number} markup at or above the floor to ask next cycle
 */
function nextMarkup(cycle) {
    const { markup, sold, floor } = cycle;
    const expected = expectedSales(cycle);
    if (expected <= 0 || (sold <= 0 && cycle.stored <= 0)) return Math.max(markup, floor);
    if (isSoldOut(cycle)) return Math.max(markup * SOLD_OUT_RAISE, floor);

    return Math.max(markup * Math.sqrt(sold / expected) * PREMIUM, floor);
}

/**
 * Markup for a material, never above its floor (the real markup limit, tiny next to the market price, so the
 * climb above it is not worth an overshoot). When demand at the floor is below supply the markup goes negative:
 * at or below market price the game scales sales by marketPrice / price, so the discount that clears the stock
 * earns the same as selling part of it at market price, and the warehouse stays empty.
 * @param {SalesCycle} cycle
 * @param {number} marketPrice
 * @returns {number} markup over market price to ask next cycle, negative for a discount
 */
export function nextMaterialMarkup(cycle, marketPrice) {
    const { markup, sold, floor } = cycle;
    const deepest = -marketPrice * (1 - LOWEST_PRICE_SHARE);
    const expected = expectedSales(cycle);
    if (expected <= 0 || sold <= 0) return Math.max(deepest, Math.min(floor, markup));

    const clearing = Math.min(marketPrice + markup, marketPrice) * sold / expected - marketPrice;
    const recovery = isSoldOut(cycle) ? marketPrice * DISCOUNT_RECOVERY : 0;

    return Math.max(deepest, Math.min(floor, clearing + recovery));
}

/**
 * Markup for a product: climbs above the floor while the city sells out, and clears unsold stock with a discount
 * like a material when demand at the floor is below supply.
 * @param {SalesCycle} cycle
 * @param {number} marketPrice the product's production cost
 * @returns {number} markup over market price to ask next cycle, negative for a discount
 */
export function nextProductMarkup(cycle, marketPrice) {
    const { markup, floor } = cycle;
    const climbing = markup > floor * FLOOR_BAND || (markup >= floor && isSoldOut(cycle));

    return climbing ? nextMarkup(cycle) : nextMaterialMarkup(cycle, marketPrice);
}

/**
 * @param {SalesCycle} cycle
 * @returns {number} units per second on offer in the coming cycle
 */
function expectedSales({ stored, produced }) {
    return stored / CYCLE_SECONDS + produced;
}

/**
 * @param {SalesCycle} cycle
 * @returns {boolean}
 */
function isSoldOut({ sold, stored }) {
    return stored <= sold * CYCLE_SECONDS * SOLD_OUT_STOCK_SHARE;
}

/**
 * @param {string | number} desiredSellPrice as the game reports it: "MP", "MP+12.5" or a plain price
 * @param {number} marketPrice
 * @returns {number} markup over market price, 0 when the price is not one this module wrote
 */
export function markupOf(desiredSellPrice, marketPrice) {
    if (typeof desiredSellPrice === "number") return Math.max(0, desiredSellPrice - marketPrice);
    if (!desiredSellPrice.startsWith(`${MARKET_PRICE}+`)) return 0;

    const markup = Number(desiredSellPrice.slice(MARKET_PRICE.length + 1));

    return Number.isFinite(markup) ? markup : 0;
}

/**
 * @param {number} markup
 * @returns {string} price the game re-evaluates against the market price every cycle
 */
export function priceWithMarkup(markup) {
    return `${MARKET_PRICE}+${markup}`;
}
