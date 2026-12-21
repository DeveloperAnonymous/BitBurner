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
 * @typedef {"material" | "product"} DivisionRole
 * @typedef {Record<number, number>} RoundTable value for the highest round key not above the current round
 * @typedef {{ name: string, industry: CorpIndustryName, role: DivisionRole, firstRound: number,
 *   officeSize: RoundTable, warehouseLevel: RoundTable, adverts: RoundTable }} DivisionPlan
 */

/** @type {DivisionPlan[]} */
export const DIVISION_PLANS = [
    {
        name: "Agri",
        industry: "Agriculture",
        role: "material",
        firstRound: 1,
        officeSize: { 1: 4, 2: 6 },
        warehouseLevel: { 1: 3, 2: 10 },
        adverts: { 1: 2, 2: 4 },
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
    {
        name: "Tobacco",
        industry: "Tobacco",
        role: "product",
        firstRound: 3,
        officeSize: { 3: 9 },
        warehouseLevel: { 3: 3 },
        adverts: { 3: 1 },
    },
];

/**
 * Share of current funds a new division may cost, counting every city's office and warehouse and its unlocks.
 * Below that it waits for a later round: a half-built division earns nothing and leaves no money for the others.
 */
export const DIVISION_FUND_SHARE = 0.8;

/**
 * One-time unlocks to buy, in priority order, from the round given and once the named division exists.
 * @type {{ name: CorpUnlockName, firstRound: number, division: string }[]}
 */
export const UNLOCK_PLAN = [
    { name: "Smart Supply", firstRound: 1, division: "Agri" },
    { name: "Export", firstRound: 2, division: "Chem" },
];

/** @type {Record<number, Partial<Record<CorpUpgradeName, number>>>} level caps for rounds before GROWTH_ROUND */
export const UPGRADE_LEVELS = {
    1: { "Smart Storage": 3 },
    2: { "Smart Storage": 5, "Smart Factories": 3 },
};

/** @type {CorpUpgradeName[]} levelled upgrades bought from GROWTH_ROUND on, in priority order */
export const GROWTH_UPGRADES = [
    "ABC SalesBots",
    "Smart Factories",
    "Smart Storage",
    "FocusWires",
    "Neural Accelerators",
    "Speech Processor Implants",
    "Nuoptimal Nootropic Injector Implants",
    "Project Insight",
];

/** Share of current funds one purchase may cost, from GROWTH_ROUND on. */
export const FUND_SHARE = {
    wilson: 0.01,
    advert: 0.1,
    upgrade: 0.02,
    warehouse: 0.02,
    boost: 0.1,
    mainOffice: 1,
    supportOffice: 0.1,
    materialOffice: 0.02,
    productDesign: 0.05,
    productMarketing: 0.05,
};

export const OFFICE_GROWTH_STEP = { main: 15, support: 9, material: 3 };
export const MAX_PURCHASES_PER_PASS = 20;

/** @typedef {Partial<Record<Exclude<CorpEmployeePosition, "Unassigned">, number>>} JobWeights */

/** Job weights; leftover seats go to jobs in the order listed. RP only comes from R&D seats. */
export const JOB_LAYOUTS = {
    /** @type {JobWeights} */
    researchOnly: { "Research & Development": 1 },
    /** @type {JobWeights} */
    balanced: { Engineer: 1, Operations: 1, Business: 1, Management: 1 },
    /** @type {JobWeights} */
    materialWithResearch: { "Research & Development": 1, Engineer: 1, Operations: 1, Business: 1, Management: 1 },
    /** @type {JobWeights} */
    engineerHeavy: { Engineer: 2, "Research & Development": 1, Operations: 1, Business: 1, Management: 1 },
    /** @type {JobWeights} */
    productSupport: { Engineer: 1, Operations: 1, Business: 1, Management: 1, "Research & Development": 8 },
    /** @type {JobWeights} */
    productMain: { Engineer: 4, Management: 4, Operations: 1, Business: 1 },
};

/** Round 1: keep the whole Agriculture office on R&D until it has this much RP. */
export const FIRST_ROUND_RP = 55;

/** Energy or morale this far below max triggers tea or a party. */
export const MORALE_MARGIN = 0.5;

/** @type {Record<DivisionRole, number>} share of warehouse space filled with boost materials */
export const BOOST_SPACE_SHARE = { material: 0.6, product: 0.4 };
export const MAX_WAREHOUSE_FILL = 0.9;
export const CONGESTED_WAREHOUSE_FILL = 0.98;

export const SELL_AMOUNT = "MAX";
export const SELL_PRICE = "MP";
export const EXPORT_AMOUNT = "(IPROD+IINV/10)*(-1)";

/** Export routes per city, in priority order (routes are served first come, first served). */
export const EXPORT_ROUTES = [
    { material: /** @type {CorpMaterialName} */ ("Plants"), from: "Agri", to: ["Tobacco", "Chem"] },
    { material: /** @type {CorpMaterialName} */ ("Chemicals"), from: "Chem", to: ["Agri"] },
];

/**
 * Research in priority order. A group is bought only when its total remaining cost is at most rpShare of the
 * division's RP, and nothing later is bought before it.
 * @type {{ names: CorpResearchName[], rpShare: number, productOnly: boolean }[]}
 */
export const RESEARCH_PLAN = [
    { names: ["Hi-Tech R&D Laboratory", "Market-TA.I", "Market-TA.II"], rpShare: 1, productOnly: true },
    { names: ["Hi-Tech R&D Laboratory"], rpShare: 0.5, productOnly: false },
    { names: ["Overclock"], rpShare: 0.2, productOnly: false },
    { names: ["Sti.mu"], rpShare: 0.2, productOnly: false },
    { names: ["Automatic Drug Administration"], rpShare: 0.2, productOnly: false },
    { names: ["Go-Juice"], rpShare: 0.2, productOnly: false },
    { names: ["CPH4 Injections"], rpShare: 0.2, productOnly: false },
    { names: ["Drones"], rpShare: 0.1, productOnly: false },
    { names: ["Drones - Assembly"], rpShare: 0.1, productOnly: false },
    { names: ["Self-Correcting Assemblers"], rpShare: 0.1, productOnly: false },
    { names: ["Drones - Transport"], rpShare: 0.1, productOnly: false },
    { names: ["uPgrade: Fulcrum"], rpShare: 0.1, productOnly: true },
];

/** @type {Record<number, number>} offer at which a round is accepted at once, once its readiness checks pass */
export const OFFER_TARGET = { 1: 300e9, 2: 3e12, 3: 30e12, 4: 300e12 };

/** Without reaching the target, accept once the best offer of the last window is within this share of the window before. */
export const PLATEAU_WINDOW_CYCLES = 10;
export const PLATEAU_TOLERANCE = 0.03;

/** @type {Record<string, number>} RP each division needs before round 2 is accepted */
export const SECOND_ROUND_RP = { Agri: 350, Chem: 200 };

/** From round 3 on, finished products each product division needs before an offer is accepted. */
export const FINISHED_PRODUCTS_TO_ACCEPT = 0;

/**
 * Profit per second at which /corp-late/ takes over. Its spending and extra divisions starve a young corporation,
 * but once profit is this high they earn far more than this plan's single product division.
 */
export const LATE_GAME_PROFIT = 1e25;

export const OFFER_HISTORY_FILE = "corp/offers.txt";

/** Shares sold at the IPO after round 4; 0 keeps every remaining share with you. */
export const IPO_SHARES = 0;

/** Share of profit paid to shareholders once public; the rest stays in the corporation to keep it growing. */
export const DIVIDEND_RATE = 0;
