/**
 * Tunable numbers for the corporation scripts. Round N means "before accepting investment offer N";
 * round 5 means all four offers are taken.
 */

export const STATUS_PORT = 11;
export const DEFAULT_CORP_NAME = "BitCorp";
export const MAIN_PRODUCT_CITY = "Aevum";
export const GROWTH_ROUND = 3;
export const LAST_OFFER_ROUND = 4;
/**
 * Once every offer is taken more product divisions open. Office and upgrade prices grow geometrically, so each
 * reaches nearly the first one's size for a small part of the income, and its products sell on their own
 * demand. A late division trails in research points but its AdVerts are all bought at the Wilson Analytics
 * level reached by then, which gives it far more awareness per AdVert.
 */
const EXTRA_PRODUCT_ROUND = LAST_OFFER_ROUND + 1;
const EXTRA_PRODUCT_DIVISION_COUNT = 14;
const EXTRA_PRODUCT_DIVISIONS = Array.from({ length: EXTRA_PRODUCT_DIVISION_COUNT }, (_, index) => `Tobacco${index + 2}`);
/**
 * The game allows 20 divisions. A product division left short of Plants buys quality-1 Plants on the market and
 * earns next to nothing, so ration.js hands each an equal share, and revenue grows with the square root of that
 * share. One Agriculture division's warehouses hold about 190 million Plants a second, and a product division
 * with four products on sale can use about 50 million; four suppliers for fourteen buyers is the split that
 * roughly maximises buyers * sqrt(Plants per buyer) within the 20 divisions; Chem takes the last one, which
 * leaves fifteen buyers.
 */
const EXTRA_PLANT_SUPPLIERS = ["Agri2", "Agri3", "Agri4"];
const PLANT_SUPPLIERS = ["Agri", ...EXTRA_PLANT_SUPPLIERS];
const PLANT_BUYERS = ["Tobacco", ...EXTRA_PRODUCT_DIVISIONS];

/**
 * @param {number} supplierIndex
 * @returns {string[]} the product divisions this supplier feeds, dealt out in turn
 */
function buyersOf(supplierIndex) {
    return PLANT_BUYERS.filter((_, index) => index % PLANT_SUPPLIERS.length === supplierIndex);
}

/**
 * @typedef {"material" | "product"} DivisionRole
 * @typedef {Record<number, number>} RoundTable value for the highest round key not above the current round
 * @typedef {{ name: string, industry: CorpIndustryName, role: DivisionRole, firstRound: number,
 *   officeSize: RoundTable, mainOfficeSize?: RoundTable, warehouseLevel: RoundTable, adverts: RoundTable }} DivisionPlan
 *   mainOfficeSize is the minimum for a product division's office in MAIN_PRODUCT_CITY, where products are developed
 */

/** @type {DivisionPlan[]} */
export const DIVISION_PLANS = [
    {
        name: "Agri",
        industry: "Agriculture",
        role: "material",
        firstRound: 1,
        officeSize: { 1: 4, 2: 8 },
        warehouseLevel: { 1: 4, 2: 10 },
        adverts: { 1: 2, 2: 8 },
    },
    {
        name: "Chem",
        industry: "Chemical",
        role: "material",
        firstRound: 2,
        officeSize: { 2: 3 },
        warehouseLevel: { 2: 2 },
        adverts: { 2: 0 },
    },
    ...EXTRA_PLANT_SUPPLIERS.map(name => lateSupplyDivision(name, "Agriculture")),
    {
        name: "Tobacco",
        industry: "Tobacco",
        role: "product",
        firstRound: 3,
        officeSize: { 3: 9 },
        mainOfficeSize: { 3: 24 },
        warehouseLevel: { 3: 3 },
        adverts: { 3: 1 },
    },
    ...EXTRA_PRODUCT_DIVISIONS.map(extraProductDivision),
];

/**
 * A material division opened once every offer is taken, to feed the others.
 * @param {string} name
 * @param {CorpIndustryName} industry
 * @returns {DivisionPlan}
 */
function lateSupplyDivision(name, industry) {
    return {
        name,
        industry,
        role: "material",
        firstRound: EXTRA_PRODUCT_ROUND,
        officeSize: { [EXTRA_PRODUCT_ROUND]: 9 },
        warehouseLevel: { [EXTRA_PRODUCT_ROUND]: 3 },
        adverts: { [EXTRA_PRODUCT_ROUND]: 0 },
    };
}

/**
 * @param {string} name
 * @returns {DivisionPlan}
 */
function extraProductDivision(name) {
    return {
        name,
        industry: "Tobacco",
        role: "product",
        firstRound: EXTRA_PRODUCT_ROUND,
        officeSize: { [EXTRA_PRODUCT_ROUND]: 9 },
        mainOfficeSize: { [EXTRA_PRODUCT_ROUND]: 24 },
        warehouseLevel: { [EXTRA_PRODUCT_ROUND]: 3 },
        adverts: { [EXTRA_PRODUCT_ROUND]: 1 },
    };
}

/**
 * One-time unlocks to buy, in priority order, from the round given. Smart Supply waits for round 2: its $25b is
 * most of round 1's spare money, and supply.js orders the inputs itself until then.
 */
export const UNLOCK_PLAN = [
    { name: /** @type {CorpUnlockName} */ ("Smart Supply"), firstRound: 2 },
    { name: /** @type {CorpUnlockName} */ ("Export"), firstRound: 2 },
];

/** @type {Record<number, Partial<Record<CorpUpgradeName, number>>>} level caps for rounds before GROWTH_ROUND */
export const UPGRADE_LEVELS = {
    1: { "Smart Storage": 4 },
    2: { "Smart Storage": 10, "Smart Factories": 10 },
};

/**
 * Levelled upgrades bought from GROWTH_ROUND on, in priority order. Project Insight leads: it speeds up RP, and
 * product revenue grows faster with RP than with anything the other upgrades raise.
 * @type {CorpUpgradeName[]}
 */
export const GROWTH_UPGRADES = [
    "Project Insight",
    "Smart Factories",
    "ABC SalesBots",
    "FocusWires",
    "Neural Accelerators",
    "Speech Processor Implants",
    "Nuoptimal Nootropic Injector Implants",
    "Smart Storage",
];

/**
 * Share of current funds one purchase may cost, from GROWTH_ROUND on. Measured paybacks: with products earning
 * $77b/s an AdVert (about +1% product revenue) pays back in a minute and every upgrade in minutes, so spending is
 * limited by income and the shares only split it. Wilson, AdVert and warehouse shares are scaled by the part of
 * revenue their kind of division brings in (see productRevenueShare), so they stay small while materials earn
 * the most.
 */
export const FUND_SHARE = {
    wilson: 0.5,
    advert: 0.2,
    upgrade: 0.1,
    materialWarehouse: 0.1,
    /** floor for material warehouses however little materials earn: they feed the product divisions their inputs */
    inputSupplyWarehouse: 0.001,
    productWarehouse: 0.05,
    /** unlike the others, the share of funds a whole pass may spend: boost orders are many and would compound */
    boost: 0.5,
    /** a product's rating grows in step with the staff that develops it, so this office is bought as soon as funds cover it */
    mainOffice: 1,
    supportOffice: 0.05,
    materialOffice: 0.002,
    /** material offices once products earn the money (scaled by their share of revenue): engineers set input quality */
    supplyOffice: 0.05,
    /**
     * design and marketing money raise a product's rating and markup limit with its 0.1 power, while everything
     * else sits on a geometric price frontier where more money adds little
     */
    productDesign: 0.3,
    productMarketing: 0.3,
};

export const OFFICE_GROWTH_STEP = { main: 15, support: 9, material: 3 };

/** Other growth purchases pause while the main office's next step costs at most this many cycles of profit. */
export const MAIN_OFFICE_SAVING_CYCLES = 3;
export const MAX_PURCHASES_PER_PASS = 100;

/** @typedef {Partial<Record<Exclude<CorpEmployeePosition, "Unassigned">, number>>} JobWeights */

/** Job weights; leftover seats go to jobs in the order listed. RP only comes from R&D seats. */
export const JOB_LAYOUTS = {
    /** @type {JobWeights} */
    researchOnly: { "Research & Development": 1 },
    /** @type {JobWeights} */
    balanced: { Engineer: 1, Operations: 1, Business: 1, Management: 1 },
    /** @type {JobWeights} */
    materialWithResearch: { "Research & Development": 1, Engineer: 1, Operations: 1, Management: 1 },
    /**
     * Once products earn the money: a material's quality cap is its engineers' production / 90, and material
     * output is limited by warehouse space long before staff (measured: Agriculture's staff could make 21 times
     * what its warehouses hold with 20% of seats on Operations and Management), so nearly everyone engineers.
     * @type {JobWeights}
     */
    qualitySupply: { Engineer: 32, Operations: 1, Management: 1 },
    /**
     * Support offices once every offer is taken, when ration.js caps their output: measured there, staff could
     * make 26% more than the cap allows and engineers add little to output (Operations ^ 0.4 against
     * Engineer ^ 0.3), so the idle seats go to research and Business. Tried on seven divisions against twins
     * rebuilt in the same pass: 10% more RP a minute, output still at the cap, revenue growth 1.53x against
     * 1.47x over 31 minutes.
     * @type {JobWeights}
     */
    rationedSupport: { Operations: 19, Management: 19, Engineer: 2, Business: 40, "Research & Development": 120 },
    /** @type {JobWeights} */
    engineerHeavy: { Engineer: 2, "Research & Development": 1, Operations: 1, Business: 1, Management: 1 },
    /** @type {JobWeights} product development speed is (Engineer^0.34 + Operations^0.2) * a Management bonus; Business adds nothing to it */
    productMain: { Engineer: 4, Management: 3, Operations: 1, Business: 1 },
    /**
     * Support offices while output is not rationed. Half on research, measured on twin divisions opened in the
     * same pass: two thirds on research earned 17%
     * less after 30 minutes (6% more RP, 23% less production); one third on research earned no more after 40
     * minutes and left the division with 18% less RP and a 14% lower newest rating.
     * @type {JobWeights}
     */
    productSupport: { Engineer: 1, Operations: 1, Business: 1, Management: 1, "Research & Development": 4 },
};

/** Round 1: keep the whole Agriculture office on R&D until it has this much RP. */
export const FIRST_ROUND_RP = 55;

/** Energy or morale this far below max triggers tea or a party. */
export const MORALE_MARGIN = 0.5;

/**
 * Share of warehouse space filled with boost materials, by round. Once every offer is taken a material
 * division's staff could make about 1,000 times what its warehouse has room for, so nearly all the space goes
 * to output and the boosts above this share are sold off.
 * @type {Record<DivisionRole, RoundTable>}
 */
export const BOOST_SPACE_SHARE = { material: { 1: 0.4, [EXTRA_PRODUCT_ROUND]: 0.01 }, product: { 1: 0.4 } };
export const MAX_WAREHOUSE_FILL = 0.9;
export const CONGESTED_WAREHOUSE_FILL = 0.98;

export const SELL_AMOUNT = "MAX";
export const SELL_PRICE = "MP";
export const EXPORT_AMOUNT = "(IPROD+IINV/10)*(-1)";

/**
 * Export routes per city, in priority order (routes are served first come, first served). They close the quality
 * loop: a product's effective rating is sqrt(rating) * the quality of its Plants, and a material's quality is
 * sqrt(its cap) * the mean quality of its inputs, where anything bought on the market has quality 1. Chem feeds
 * the Agriculture divisions and the first of them feeds Chem. Water stays a market purchase: Chemicals alone
 * lift the mean far above what the cap needs, and imported Water would wait a full cycle in the warehouse,
 * taking a fifth of the space that limits Plants output. A route without an amount sends what the importer
 * needs (EXPORT_AMOUNT). Chem splits its output evenly: a little high-quality Chemicals is enough for each
 * Agriculture division, and first come, first served would leave the later ones none.
 * @type {{ material: CorpMaterialName, from: string, to: string[], amount?: string }[]}
 */
export const EXPORT_ROUTES = [
    ...PLANT_SUPPLIERS.map((supplier, index) => ({
        material: /** @type {CorpMaterialName} */ ("Plants"),
        from: supplier,
        to: supplier === "Agri" ? ["Chem", ...buyersOf(index)] : buyersOf(index),
    })),
    { material: /** @type {CorpMaterialName} */ ("Chemicals"), from: "Chem", to: PLANT_SUPPLIERS, amount: `EPROD/${PLANT_SUPPLIERS.length}` },
];

/** Share of its RP a product division may spend on one research group besides the laboratory. */
const PRODUCT_RP_SHARE = 0.01;

/**
 * Research in priority order. A group is bought only when its total remaining cost is at most its share of the
 * division's RP (rpShare in a material division, productRpShare in a product division), and nothing later is
 * bought before it. A product's rating grows with the RP held when it is finished, so a product division only
 * buys what costs it next to nothing. The product slots come first there: once ration.js caps a division's
 * output, the price of each product rises as its share of that output falls, so revenue grows with the square
 * root of the number of products on sale.
 * @type {{ names: CorpResearchName[], rpShare: number, productRpShare: number }[]}
 */
export const RESEARCH_PLAN = [
    { names: ["Hi-Tech R&D Laboratory"], rpShare: 0.5, productRpShare: 0.5 },
    { names: ["uPgrade: Fulcrum"], rpShare: 0, productRpShare: PRODUCT_RP_SHARE },
    { names: ["uPgrade: Capacity.I"], rpShare: 0, productRpShare: PRODUCT_RP_SHARE },
    { names: ["uPgrade: Capacity.II"], rpShare: 0, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Overclock"], rpShare: 0.2, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Sti.mu"], rpShare: 0.2, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Automatic Drug Administration"], rpShare: 0.2, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Go-Juice"], rpShare: 0.2, productRpShare: PRODUCT_RP_SHARE },
    { names: ["CPH4 Injections"], rpShare: 0.2, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Drones"], rpShare: 0.1, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Drones - Assembly"], rpShare: 0.1, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Self-Correcting Assemblers"], rpShare: 0.1, productRpShare: PRODUCT_RP_SHARE },
    { names: ["Drones - Transport"], rpShare: 0.1, productRpShare: PRODUCT_RP_SHARE },
];

/** @type {Record<number, number>} offer at which a round is accepted at once, once its readiness checks pass */
export const OFFER_TARGET = { 1: 275e9, 2: 1.5e12, 3: 10e12, 4: 300e12 };

/** Without reaching the target, accept once the best offer of the last window is within this share of the window before. */
export const PLATEAU_WINDOW_CYCLES = 20;
export const PLATEAU_TOLERANCE = 0.03;

/** @type {Record<string, number>} RP each division needs before round 2 is accepted */
export const SECOND_ROUND_RP = { Agri: 700, Chem: 390 };

/**
 * From round 3 on, finished products each product division needs before an offer is accepted. One is enough: an
 * offer is worth about 54 hours of current profit, far more than the wait for a second product adds to it.
 */
export const FINISHED_PRODUCTS_TO_ACCEPT = 1;

export const OFFER_HISTORY_FILE = "corp/offers.txt";

/** Shares sold at the IPO after round 4; 0 keeps every remaining share with you. */
export const IPO_SHARES = 0;

/** Share of profit paid to shareholders once public; the rest stays in the corporation to keep it growing. */
export const DIVIDEND_RATE = 0.1;
