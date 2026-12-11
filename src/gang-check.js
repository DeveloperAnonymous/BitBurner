/** @param {NS} ns */
export async function main(ns) {
  for (const name of ns.gang.getTaskNames()) {
    const t = ns.gang.getTaskStats(name);
    ns.tprint(`${name}: cha ${t.chaWeight}, str ${t.strWeight}, dex ${t.dexWeight}, hack ${t.hackWeight}`);
  }
}