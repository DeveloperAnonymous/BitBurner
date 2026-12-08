/** @param {NS} ns */
export async function main(ns) {
  if (!ns.stock.hasTixApiAccess()) {
    ns.tprint("❌ ERROR: TIX API Access is required to read stock positions.");
    return;
  }

  const COMMISSION = 100000; // $100k flat fee per sell transaction
  const symbols = ns.stock.getSymbols();

  let totalNetPayout = 0;
  let totalCostBasis = 0;
  let activePositions = 0;

  ns.tprint("==========================================================================");
  ns.tprint(" SYM   | TYPE  | SHARES       | NET PAYOUT      | PROFIT / LOSS");
  ns.tprint("--------------------------------------------------------------------------");

  for (const sym of symbols) {
    const [longShares, longAvgPrice, shortShares, shortAvgPrice] = ns.stock.getPosition(sym);

    // Long position: sell at current Bid price minus $100k commission
    if (longShares > 0) {
      const bidPrice = ns.stock.getBidPrice(sym);
      const netSale = longShares * bidPrice - COMMISSION;
      const cost = longShares * longAvgPrice;
      const profit = netSale - cost;

      totalNetPayout += netSale;
      totalCostBasis += cost;
      activePositions++;

      ns.tprint(
        ` ${sym.padEnd(5)} | LONG  | ${ns.format.number(longShares, 2).padEnd(12)} | ` +
        `$${ns.format.number(netSale, 3).padEnd(14)} | ${profit >= 0 ? "+" : "-"}$${ns.format.number(Math.abs(profit), 3)}`
      );
    }

    // Short position: cover at current Ask price minus $100k commission
    if (shortShares > 0) {
      const askPrice = ns.stock.getAskPrice(sym);
      const netSale = shortShares * (2 * shortAvgPrice - askPrice) - COMMISSION;
      const cost = shortShares * shortAvgPrice;
      const profit = netSale - cost;

      totalNetPayout += netSale;
      totalCostBasis += cost;
      activePositions++;

      ns.tprint(
        ` ${sym.padEnd(5)} | SHORT | ${ns.format.number(shortShares, 2).padEnd(12)} | ` +
        `$${ns.format.number(netSale, 3).padEnd(14)} | ${profit >= 0 ? "+" : "-"}$${ns.format.number(Math.abs(profit), 3)}`
      );
    }
  }

  if (activePositions === 0) {
    ns.tprint(" No active stock positions found.");
    ns.tprint("==========================================================================");
    return;
  }

  const totalProfit = totalNetPayout - totalCostBasis;
  const totalLiquidCash = ns.getServerMoneyAvailable("home") + totalNetPayout;

  ns.tprint("==========================================================================");
  ns.tprint(` Active Positions : ${activePositions}`);
  ns.tprint(` Total Cost Basis : $${ns.format.number(totalCostBasis, 3)}`);
  ns.tprint(` Net Stock Value  : $${ns.format.number(totalNetPayout, 3)} (after $100k/pos commission)`);
  ns.tprint(` Net Profit/Loss  : ${totalProfit >= 0 ? "+" : "-"}$${ns.format.number(Math.abs(totalProfit), 3)}`);
  ns.tprint(` Cash After Sell  : $${ns.format.number(totalLiquidCash, 3)}`);
  ns.tprint("==========================================================================");
}