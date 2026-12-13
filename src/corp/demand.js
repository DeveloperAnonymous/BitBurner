/**
 * How advertising moves product demand, from the corporation docs (optimal-selling-price-market-ta2.md).
 * Pure math, no ns calls.
 */

const ADVERT_POWER = 0.85;
const MIN_RATIO = 0.01;
const POPULARITY_OFFSET = 0.001;

/**
 * The advertising part of a product's potential sales volume.
 * @param {{ awareness: number, popularity: number }} division
 * @param {number} advertisingFactor the industry's advertising factor
 * @returns {number}
 */
export function advertFactor({ awareness, popularity }, advertisingFactor) {
    const ratio = awareness === 0 ? MIN_RATIO : Math.max(MIN_RATIO, (popularity + POPULARITY_OFFSET) / awareness);

    return ((awareness + 1) ** advertisingFactor * (popularity + 1) ** advertisingFactor * ratio) ** ADVERT_POWER;
}

/**
 * Above the markup limit the price that sells a fixed output grows with the square root of potential sales, so
 * this is the factor a markup must move by when advertising changed since it was set.
 * @param {number | undefined} factorBefore advertFactor when the prices were set, undefined when unknown
 * @param {number} factorNow
 * @returns {number} 1 when the change cannot be told
 */
export function markupShift(factorBefore, factorNow) {
    const shift = Math.sqrt(factorNow / Number(factorBefore));

    return Number.isFinite(shift) && shift > 0 ? shift : 1;
}

/**
 * False from the AdVert that takes popularity to the game's number limit. Popularity runs ahead of awareness, so
 * it gets there first; past that point an AdVert only raises awareness, which lowers advertFactor through the
 * popularity / awareness ratio. Measured: two divisions that stopped there earned 5 and 12 times the divisions
 * that went on until awareness reached the limit too.
 * @param {{ awareness: number, popularity: number }} division
 * @returns {boolean} whether another AdVert can still raise demand
 */
export function canAdvertiseMore({ awareness, popularity }) {
    return awareness < Number.MAX_VALUE && popularity < Number.MAX_VALUE;
}
