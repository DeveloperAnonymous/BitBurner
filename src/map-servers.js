/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");

  const OUTPUT_FILE = "network-map.txt";
  const includePurchased = ns.args.includes("--pserv");
  const lines = [];
  const visited = new Set();

  const purchasedList =
    ns.cloud?.getServerNames?.() ??
    (typeof ns.getPurchasedServers === "function" ? ns.getPurchasedServers() : []);
  const purchased = new Set(purchasedList);

  function formatRam(gb) {
    if (gb >= 1024) return `${(gb / 1024).toFixed(2)}TB`;
    return `${gb.toFixed(2)}GB`;
  }

  function crawl(host, prefix = "", isLast = true, isRoot = true) {
    visited.add(host);

    const hasRoot = ns.hasRootAccess(host) ? "YES" : "NO";
    const reqHack = ns.getServerRequiredHackingLevel(host);
    const reqPorts = ns.getServerNumPortsRequired(host);
    const maxRam = ns.getServerMaxRam(host);

    if (isRoot) {
      lines.push(host);
    } else {
      // Blank connector line before each node so branches stay aligned
      lines.push(`${prefix}│`);
      const connector = isLast ? "└── " : "├── ";
      lines.push(`${prefix}${connector}${host}`);
    }

    const childPrefix = isRoot ? "" : prefix + (isLast ? "    " : "│   ");

    const children = ns
      .scan(host)
      .filter((next) => !visited.has(next) && (includePurchased || !purchased.has(next)));

    const statsPrefix = children.length > 0 ? `${childPrefix}│   ` : `${childPrefix}    `;

    lines.push(`${statsPrefix}Root Access: ${hasRoot}, Required hacking skill: ${reqHack}`);
    lines.push(`${statsPrefix}Number of open ports required to NUKE: ${reqPorts}`);
    lines.push(`${statsPrefix}RAM: ${formatRam(maxRam)}`);

    // Add a clean spacer line after the stats block
    lines.push(children.length > 0 ? `${childPrefix}│` : childPrefix);

    for (let i = 0; i < children.length; i++) {
      const nextHost = children[i];
      if (visited.has(nextHost)) continue;
      crawl(nextHost, childPrefix, i === children.length - 1, false);
    }
  }

  crawl("home");

  const output = lines.join("\n") + "\n";
  ns.write(OUTPUT_FILE, output, "w");

  ns.tprint(`✅ Mapped ${visited.size} servers to ${OUTPUT_FILE}`);
}

/** @param {AutocompleteData} data */
export function autocomplete(data) {
  return ["--pserv"];
}