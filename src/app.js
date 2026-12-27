import {
  AmmoraV4LaunchCurveClient, ammoraLaunchFactoryV4Abi, buildCreateAmmoraV4Launch,
  classifyAmmoraV4ExactInputFill, getAmmoraV4ConfigAtBlock, giwaSepoliaAutoRouteDeployment,
  parseAmmoraV4ConfigCreatedReceipt, parseAmmoraV4LaunchCreatedReceipt, planCreateAmmoraV4Config,
} from "@ammora-protocol/sdk";
import { createPublicClient, createWalletClient, custom, defineChain, erc20Abi, formatUnits, http, parseUnits } from "viem";

const CHAIN = defineChain({
  id: 91342, name: "GIWA Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://sepolia-rpc.giwa.io"] } },
  blockExplorers: { default: { name: "GIWA Sepolia Explorer", url: "https://sepolia-explorer.giwa.io" } },
  testnet: true,
});
const L = giwaSepoliaAutoRouteDeployment.contracts.launch;
const FACTORY = L.factory, REGISTRY = L.configRegistry, FEE_POLICY = L.feePolicy;
const TEMPLATE_CONFIG_ID = 6n;
const pub = createPublicClient({ chain: CHAIN, transport: http() });
const $ = (id) => document.getElementById(id);
const short = (a) => a ? a.slice(0, 6) + "…" + a.slice(-4) : "-";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let account = null, wallet = null, selected = null, launches = [], pendingTx = null;

function log(msg) { const el = $("log"); el.textContent = msg + "\n" + el.textContent; }
function showPlan(title, rows, txs) {
  pendingTx = txs;
  $("planTitle").textContent = title;
  $("planBody").innerHTML = rows.map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("");
  $("plan").classList.remove("hidden");
  $("plan").scrollIntoView({ behavior: "smooth" });
}
async function sendTxs(txs) {
  if (!wallet || !account) throw new Error("Connect wallet dulu.");
  const hashes = [];
  for (const tx of txs) {
    log("Minta tanda tangan: " + tx.label + " → " + short(tx.to));
    const hash = await wallet.sendTransaction({ account, chain: CHAIN, to: tx.to, data: tx.data, value: tx.value ?? 0n });
    log("Tx terkirim " + hash + " — menunggu konfirmasi…");
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("Tx gagal: " + hash);
    hashes.push({ hash, receipt });
    log("Terkonfirmasi di blok " + receipt.blockNumber);
  }
  return hashes;
}

async function connect() {
  if (!window.ethereum) { alert("Wallet injected tidak ditemukan. Buka halaman ini dari browser OKX Wallet (atau wallet EVM lain). WalletConnect belum aktif: butuh project ID."); return; }
  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  account = accounts[0];
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x164ce" }] });
  } catch (e) {
    if (e.code === 4902) await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x164ce", chainName: "GIWA Sepolia", nativeCurrency: CHAIN.nativeCurrency, rpcUrls: ["https://sepolia-rpc.giwa.io"], blockExplorerUrls: ["https://sepolia-explorer.giwa.io"] }] });
    else throw e;
  }
  wallet = createWalletClient({ chain: CHAIN, transport: custom(window.ethereum) });
  $("connectBtn").textContent = short(account);
  const bal = await pub.getBalance({ address: account });
  log("Terhubung " + account + " · saldo " + formatUnits(bal, 18) + " ETH (testnet)");
  refreshBalances();
}

async function discover() {
  $("launchList").innerHTML = "<p class='muted'>Membaca launch terbaru dari factory…</p>";
  const blk = await pub.getBlockNumber();
  const ev = ammoraLaunchFactoryV4Abi.find((x) => x.type === "event" && x.name === "LaunchCreated");
  const logs = await pub.getLogs({ address: FACTORY, event: ev, fromBlock: blk - 10000n, toBlock: blk });
  launches = logs.slice(-24).reverse().map((l) => ({ token: l.args.token, curve: l.args.curve, creator: l.args.creator, configId: l.args.configId, block: l.blockNumber }));
  await Promise.all(launches.map(async (x) => {
    try {
      const [name, symbol, decimals] = await Promise.all([
        pub.readContract({ address: x.token, abi: erc20Abi, functionName: "name" }),
        pub.readContract({ address: x.token, abi: erc20Abi, functionName: "symbol" }),
        pub.readContract({ address: x.token, abi: erc20Abi, functionName: "decimals" }),
      ]);
      Object.assign(x, { name, symbol, decimals });
    } catch { Object.assign(x, { name: "Unknown", symbol: "?", decimals: 9 }); }
  }));
  $("launchList").innerHTML = launches.map((x, i) => `
    <button class="card" data-i="${i}">
      <b>${esc(x.name)} <span class="muted">$${esc(x.symbol)}</span></b>
      <span class="muted">token ${short(x.token)} · curve ${short(x.curve)}</span>
      <span class="muted">creator ${short(x.creator)} · config #${x.configId} · blok ${x.block}</span>
    </button>`).join("") || "<p class='muted'>Belum ada launch di 10.000 blok terakhir.</p>";
  document.querySelectorAll("#launchList .card").forEach((el) => el.onclick = () => selectLaunch(launches[+el.dataset.i]));
  log("Discover: " + logs.length + " launch di 10.000 blok terakhir (blok " + blk + "), menampilkan " + launches.length + " terbaru.");
  if (launches[0]) selectLaunch(launches[0]);
}

async function curveClient(curve) { return new AmmoraV4LaunchCurveClient(pub, curve, { launchFactory: FACTORY, feePolicy: FEE_POLICY }); }

async function selectLaunch(x) {
  selected = x;
  $("tradeTitle").textContent = "Trade " + x.name + " ($" + x.symbol + ")";
  try {
    const cc = await curveClient(x.curve);
    const [state, prog] = await Promise.all([cc.getState(), cc.getMigrationProgressAtBlock(await pub.getBlockNumber())]);
    selected.state = state;
    const pct = Math.min(100, prog.progressBps / 100);
    const status = ["Uninitialized", "Active (bonding curve)", "Ready to migrate", "Migrated"][state.status] ?? state.status;
    $("graduation").innerHTML = `
      <div class="row"><span>Status</span><b>${esc(status)}</b></div>
      <div class="row"><span>Quote reserve</span><b>${formatUnits(state.quoteReserve, 18)} WETH</b></div>
      <div class="row"><span>Target graduasi</span><b>${formatUnits(state.migrationQuoteThreshold, 18)} WETH</b></div>
      <div class="row"><span>Fee kurva saat ini</span><b>${state.currentFeeBps / 100}%</b></div>
      <div class="bar"><div style="width:${pct}%"></div></div>
      <p class="muted">Progress graduasi ${pct.toFixed(2)}%${state.status === 3 ? " · pool " + short(state.canonicalPool) : ""}</p>
      ${state.status === 2 ? '<button id="migrateBtn" class="primary">Preview migrate (graduasi)</button>' : ""}`;
    const mb = $("migrateBtn");
    if (mb) mb.onclick = async () => {
      const plan = await cc.planMigrate();
      showPlan("Migrate ke liquidity pool", [["Curve", x.curve], ["Ke", plan.transaction.to], ["Value", "0 ETH"], ["Catatan", "Tx terpisah setelah final buy; permissionless"]],
        [{ label: "migrate", ...plan.transaction }]);
    };
    refreshBalances();
  } catch (e) { $("graduation").innerHTML = "<p class='muted'>Gagal membaca curve: " + esc(e.message) + "</p>"; }
}

async function refreshBalances() {
  if (!account || !selected?.state) return;
  try {
    const [eth, weth, tok] = await Promise.all([
      pub.getBalance({ address: account }),
      pub.readContract({ address: selected.state.quoteToken, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
      pub.readContract({ address: selected.token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    ]);
    $("balances").textContent = `Saldo: ${formatUnits(eth, 18)} ETH · ${formatUnits(weth, 18)} WETH · ${formatUnits(tok, selected.decimals)} $${selected.symbol}`;
  } catch { /* abaikan */ }
}

async function quoteTrade() {
  if (!selected) return alert("Pilih launch dulu.");
  if (!account) return alert("Connect wallet dulu (quote butuh alamat penerima).");
  const side = $("side").value, baseForQuote = side === "sell";
  const amountStr = $("amount").value.trim();
  if (!amountStr || +amountStr <= 0) return alert("Isi jumlah.");
  const inDec = baseForQuote ? selected.decimals : 18;
  const outDec = baseForQuote ? 18 : selected.decimals;
  const amountIn = parseUnits(amountStr, inDec);
  const cc = await curveClient(selected.curve);
  const plan = await cc.planSwapExactInput({
    includedAmountIn: amountIn, baseForQuote, allowPartialFill: false,
    slippageBps: 100, recipient: account, deadline: BigInt(Math.floor(Date.now() / 1000) + 1200),
  });
  const fill = classifyAmmoraV4ExactInputFill(plan.quote, baseForQuote);
  if (fill.kind === "terminal-dust") return alert("Quote terminal-dust (output nol). Kurangi jumlah / berhenti.");
  const req = plan.approvalRequirement;
  const allowance = await pub.readContract({ address: req.token, abi: erc20Abi, functionName: "allowance", args: [account, req.spender] });
  const txs = [];
  if (allowance < req.amount) txs.push({ label: "approve " + short(req.token), to: req.token, data: encodeApprove(req.spender, req.amount), value: 0n });
  txs.push({ label: side + " $" + selected.symbol, ...plan.transaction });
  showPlan((baseForQuote ? "Sell" : "Buy") + " $" + selected.symbol + " — preview sebelum tanda tangan", [
    ["Kamu kirim", amountStr + (baseForQuote ? " $" + selected.symbol : " WETH")],
    ["Estimasi terima", formatUnits(plan.quote.amountOut, outDec) + (baseForQuote ? " WETH" : " $" + selected.symbol)],
    ["Minimum terima (slippage 1%)", formatUnits(plan.quote.minimumAmountOut, outDec)],
    ["Fee kurva", formatUnits(plan.quote.fee, baseForQuote ? 18 : 18) + " (raw " + plan.quote.fee + ") · " + (selected.state.currentFeeBps / 100) + "%"],
    ["Sisa tak terpakai", plan.quote.amountLeft.toString() + " raw"],
    ["Approval dibutuhkan", allowance < req.amount ? "Ya: " + formatUnits(req.amount, inDec) + " ke curve " + short(req.spender) : "Tidak (allowance cukup)"],
    ["Tx ke", plan.transaction.to],
    ["Value", formatUnits(plan.transaction.value ?? 0n, 18) + " ETH"],
  ], txs);
}
function encodeApprove(spender, amount) {
  // approve(address,uint256)
  return "0x095ea7b3" + spender.slice(2).toLowerCase().padStart(64, "0") + amount.toString(16).padStart(64, "0");
}

async function previewConfig() {
  if (!account) return alert("Connect wallet dulu — Config owner = wallet kamu.");
  const blk = await pub.getBlockNumber();
  const tpl = await getAmmoraV4ConfigAtBlock(pub, REGISTRY, TEMPLATE_CONFIG_ID, blk);
  const config = structuredClone(tpl.config);
  config.partnerRecipient = account;
  config.leftoverReceiver = account;
  config.liquidityDistribution.partner = account;
  const plan = await planCreateAmmoraV4Config(pub, REGISTRY, config, tpl.segments, account, account);
  showPlan("Register Config DionPad (preview, simulasi lolos)", [
    ["Template", "Config #6 resmi (ekonomi sama, penerima diganti wallet kamu)"],
    ["Config owner / partner fee", account],
    ["Quote token", "WETH " + short(config.quoteToken)],
    ["Supply token", formatUnits(config.totalSupply, config.tokenDecimals) + " (" + config.tokenDecimals + " desimal)"],
    ["Fee trading", config.cliffFeeBps / 100 + "% (creator " + config.creatorShareOfNonProtocolBps / 100 + "% dari non-protokol, partner sisanya)"],
    ["Target graduasi", formatUnits(config.migrationQuoteThreshold, 18) + " WETH"],
    ["Pool creation fee", formatUnits(config.poolCreationFee, 18) + " ETH"],
    ["Config ID perkiraan", "#" + plan.expectedConfigId + " (final dari receipt)"],
    ["Tx ke registry", plan.transaction.to],
  ], [{ label: "register config", ...plan.transaction, after: async (receipt) => {
    const r = parseAmmoraV4ConfigCreatedReceipt(receipt, REGISTRY);
    localStorage.setItem("dionpadConfigId", r.configId.toString());
    $("configId").value = r.configId.toString();
    log("Config terdaftar: #" + r.configId + " hash " + r.configHash);
  } }]);
}

async function previewCreate() {
  if (!account) return alert("Connect wallet dulu.");
  const configIdStr = $("configId").value.trim();
  if (!configIdStr) return alert("Isi Config ID dulu (daftar Config di langkah 1, atau pakai Config yang sudah ada).");
  const name = $("tokenName").value.trim(), symbol = $("tokenSymbol").value.trim().toUpperCase();
  if (!name || !symbol) return alert("Isi nama + simbol token.");
  const blk = await pub.getBlockNumber();
  const snap = await getAmmoraV4ConfigAtBlock(pub, REGISTRY, BigInt(configIdStr), blk);
  if (!snap.enabled) log("Peringatan: Config #" + configIdStr + " enabled=false di registry (template #6 juga begitu; Config barumu akan enabled).");
  const metadataURI = $("metadataURI").value.trim() || "https://example.com/token.json";
  const tx = buildCreateAmmoraV4Launch(
    { name, symbol, metadataURI, creatorMetadataURI: metadataURI, tokenDecimals: snap.config.tokenDecimals },
    BigInt(configIdStr), snap.config.poolCreationFee);
  showPlan("Create token " + name + " ($" + symbol + ") — preview", [
    ["Config", "#" + configIdStr + " · owner " + short(snap.identity.owner)],
    ["Supply", formatUnits(snap.config.totalSupply, snap.config.tokenDecimals) + " $" + symbol],
    ["Metadata URI", metadataURI],
    ["Pool creation fee", formatUnits(snap.config.poolCreationFee, 18) + " ETH"],
    ["Tx ke factory", FACTORY],
    ["Value", formatUnits(tx.value, 18) + " ETH"],
  ], [{ label: "create token", to: FACTORY, data: tx.data, value: tx.value, after: async (receipt) => {
    const r = parseAmmoraV4LaunchCreatedReceipt(receipt, FACTORY);
    log("Token lahir: " + r.token + " · curve " + r.curve + " · config #" + r.configId);
    discover();
  } }]);
}

async function previewWrap() {
  if (!account || !selected?.state) return alert("Connect + pilih launch dulu.");
  const amt = $("wrapAmount").value.trim();
  if (!amt || +amt <= 0) return alert("Isi jumlah ETH yang di-wrap.");
  showPlan("Wrap ETH → WETH", [["Jumlah", amt + " ETH → " + amt + " WETH"], ["Ke", selected.state.quoteToken], ["Catatan", "Buy di kurva pakai WETH; gas tetap ETH"]],
    [{ label: "wrap WETH", to: selected.state.quoteToken, data: "0xd0e30db0", value: parseUnits(amt, 18), after: refreshBalances }]);
}

$("connectBtn").onclick = () => connect().catch((e) => alert(e.message));
$("refreshBtn").onclick = () => discover().catch((e) => log("Discover gagal: " + e.message));
$("quoteBtn").onclick = () => quoteTrade().catch((e) => alert("Quote gagal: " + e.message));
$("configBtn").onclick = () => previewConfig().catch((e) => alert("Preview config gagal: " + e.message));
$("createBtn").onclick = () => previewCreate().catch((e) => alert("Preview create gagal: " + e.message));
$("wrapBtn").onclick = () => previewWrap().catch((e) => alert(e.message));
$("cancelPlan").onclick = () => { pendingTx = null; $("plan").classList.add("hidden"); };
$("confirmPlan").onclick = async () => {
  if (!pendingTx) return;
  const txs = pendingTx; pendingTx = null; $("plan").classList.add("hidden");
  try {
    const results = await sendTxs(txs);
    for (let i = 0; i < txs.length; i++) if (txs[i].after) await txs[i].after(results[i].receipt);
    refreshBalances();
  } catch (e) { log("Gagal: " + e.message); alert("Gagal: " + e.message); }
};
const saved = localStorage.getItem("dionpadConfigId");
if (saved) $("configId").value = saved;
discover().catch((e) => { $("launchList").innerHTML = "<p class='muted'>Discover gagal: " + esc(e.message) + "</p>"; });
