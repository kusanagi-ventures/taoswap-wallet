---
title: 'Glossary'
description: 'Terms used in Taoswap Wallet and Bittensor account flows.'
outline: false
---

# Glossary

Terms are listed alphabetically. Use your browser's page search when you need a specific term.

<nav class="glossary-index" aria-label="Glossary letters">
  <a href="#a">A</a>
  <a href="#b">B</a>
  <a href="#c">C</a>
  <a href="#d">D</a>
  <a href="#e">E</a>
  <a href="#f">F</a>
  <a href="#h">H</a>
  <a href="#l">L</a>
  <a href="#m">M</a>
  <a href="#n">N</a>
  <a href="#o">O</a>
  <a href="#p">P</a>
  <a href="#r">R</a>
  <a href="#s">S</a>
  <a href="#t">T</a>
  <a href="#u">U</a>
  <a href="#v">V</a>
  <a href="#w">W</a>
</nav>

<div class="glossary-list">

<h2 id="a" class="glossary-letter">A</h2>
<dl class="glossary-section" aria-labelledby="a">
  <div class="glossary-entry">
    <dt id="account-capability"><a class="glossary-term-link" href="#account-capability">Account capability</a></dt>
    <dd>An action an account can perform in the wallet. Capabilities depend on the account type and available signing route. See the <a href="/accounts#account-capabilities">account capability matrix</a>.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="air-gapped"><a class="glossary-term-link" href="#air-gapped">Air-gapped</a></dt>
    <dd>A setup where the signing device has no network connection. Polkadot Vault communicates with the wallet only through QR codes.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="alpha"><a class="glossary-term-link" href="#alpha">Alpha</a></dt>
    <dd>A subnet-specific token on Bittensor. Buying stake exchanges TAO for the subnet's alpha token.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="announcement"><a class="glossary-term-link" href="#announcement">Announcement</a></dt>
    <dd>The first transaction in a delayed proxy operation. It records the intended call hash on-chain but does not execute the call.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="approval-request"><a class="glossary-term-link" href="#approval-request">Approval request</a></dt>
    <dd>A request from a dApp to connect an account or sign a message or transaction. The wallet requires a separate user decision for each signature request.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="auto-lock"><a class="glossary-term-link" href="#auto-lock">Auto-lock</a></dt>
    <dd>The timer that locks the wallet after inactivity and clears the active unlock session.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="available-tao"><a class="glossary-term-link" href="#available-tao">Available TAO</a></dt>
    <dd>TAO held by the selected account that is not currently staked. The account still needs enough available TAO to pay any fee assigned to it.</dd>
  </div>
</dl>

<h2 id="b" class="glossary-letter">B</h2>
<dl class="glossary-section" aria-labelledby="b">
  <div class="glossary-entry">
    <dt id="backup"><a class="glossary-term-link" href="#backup">Backup</a></dt>
    <dd>An encrypted <code>.tawb</code> file containing wallet data for local restoration. The backup password is required to decrypt it.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="bittensor"><a class="glossary-term-link" href="#bittensor">Bittensor</a></dt>
    <dd>The blockchain network Taoswap Wallet connects to for balances, staking, transfers, proxies, and multisig operations.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="buy"><a class="glossary-term-link" href="#buy">Buy</a></dt>
    <dd>The wallet action that adds stake to a subnet. On a non-root subnet, TAO is exchanged for that subnet's alpha token.</dd>
  </div>
</dl>

<h2 id="c" class="glossary-letter">C</h2>
<dl class="glossary-section" aria-labelledby="c">
  <div class="glossary-entry">
    <dt id="coldkey"><a class="glossary-term-link" href="#coldkey">Coldkey</a></dt>
    <dd>The account that owns TAO or stake and authorizes coldkey operations in Bittensor. In Taoswap Wallet it can be represented by a software, Ledger, Polkadot Vault, watch-only, proxy, pure proxy, or multisig setup.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="controller"><a class="glossary-term-link" href="#controller">Controller</a></dt>
    <dd>An account or multisig that can sign permitted actions for a pure proxy. The controller does not own the pure proxy's funds or stake.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="conviction"><a class="glossary-term-link" href="#conviction">Conviction</a></dt>
    <dd>The value used by locked staking to represent how strongly stake is committed. Moving a lock or changing its mode can affect conviction.</dd>
  </div>
</dl>

<h2 id="d" class="glossary-letter">D</h2>
<dl class="glossary-section" aria-labelledby="d">
  <div class="glossary-entry">
    <dt id="dapp"><a class="glossary-term-link" href="#dapp">dApp</a></dt>
    <dd>A decentralized application that connects to the wallet to read approved public accounts or request signatures.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="decaying-lock"><a class="glossary-term-link" href="#decaying-lock">Decaying lock</a></dt>
    <dd>A locked stake position whose restriction reduces over time.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="delayed-proxy"><a class="glossary-term-link" href="#delayed-proxy">Delayed proxy</a></dt>
    <dd>A proxy relationship with a block-based waiting period. The operation must be announced, wait until it is ready, and then be executed.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="delegate"><a class="glossary-term-link" href="#delegate">Delegate</a></dt>
    <dd>The account allowed to sign selected actions for a real account through a proxy relationship.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="dev-account"><a class="glossary-term-link" href="#dev-account">Dev account</a></dt>
    <dd>An account based on a public development key such as Alice or Bob. Dev accounts are for local nodes and test networks, never real funds.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="dust"><a class="glossary-term-link" href="#dust">Dust</a></dt>
    <dd>A position worth less than the chain's minimum stake. It cannot be swapped, and it is only sold whole.</dd>
  </div>
</dl>

<h2 id="e" class="glossary-letter">E</h2>
<dl class="glossary-section" aria-labelledby="e">
  <div class="glossary-entry">
    <dt id="extrinsic"><a class="glossary-term-link" href="#extrinsic">Extrinsic</a></dt>
    <dd>A transaction submitted to a Substrate-based blockchain. Transfers, staking operations, proxy calls, and multisig approvals are extrinsics.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="execute-as-proxy"><a class="glossary-term-link" href="#execute-as-proxy">Execute as proxy</a></dt>
    <dd>A staking option that uses an available proxy route instead of direct execution. Review the real account, delegate, proxy type, and fee payer before continuing.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="execute-via-proxy"><a class="glossary-term-link" href="#execute-via-proxy">Execute via Proxy</a></dt>
    <dd>A multisig option that wraps the approved operation in a selected proxy or pure proxy route. The multisig still needs its normal threshold of approvals.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="external-relay"><a class="glossary-term-link" href="#external-relay">External relay</a></dt>
    <dd>A relay service that submits a protected staking transaction for a fee. Taoswap Wallet ships without one, so the option is shown but unavailable.</dd>
  </div>
</dl>

<h2 id="f" class="glossary-letter">F</h2>
<dl class="glossary-section" aria-labelledby="f">
  <div class="glossary-entry">
    <dt id="fee-payer"><a class="glossary-term-link" href="#fee-payer">Fee payer</a></dt>
    <dd>The account whose available TAO pays the network fee. The fee payer can differ from the account that owns the funds or stake.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="fiat-value"><a class="glossary-term-link" href="#fiat-value">Fiat value</a></dt>
    <dd>An estimated value shown in a selected currency, such as USD. It depends on available price data and is not an on-chain balance.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="finney"><a class="glossary-term-link" href="#finney">Finney</a></dt>
    <dd>The Bittensor main network used for real TAO. Check the selected network before signing.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="full-screen"><a class="glossary-term-link" href="#full-screen">Full screen</a></dt>
    <dd>The wallet in a browser tab of its own, where the home stays beside what you open when the window is wide enough.</dd>
  </div>
</dl>

<h2 id="h" class="glossary-letter">H</h2>
<dl class="glossary-section" aria-labelledby="h">
  <div class="glossary-entry">
    <dt id="hotkey"><a class="glossary-term-link" href="#hotkey">Hotkey</a></dt>
    <dd>A Bittensor key used for mining or validation duties. Staking positions are associated with a hotkey on a subnet.</dd>
  </div>
</dl>

<h2 id="l" class="glossary-letter">L</h2>
<dl class="glossary-section" aria-labelledby="l">
  <div class="glossary-entry">
    <dt id="ledger-account"><a class="glossary-term-link" href="#ledger-account">Ledger account</a></dt>
    <dd>An account whose private key stays on a Ledger device. The wallet prepares the request, and the device confirms and signs it.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="limit-price"><a class="glossary-term-link" href="#limit-price">Limit Price</a></dt>
    <dd>The worst exchange rate you accept for a market-sensitive staking action. The transaction can fail or execute partially when the available rate crosses this limit.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="locked-stake"><a class="glossary-term-link" href="#locked-stake">Locked Stake</a></dt>
    <dd>Conviction-based stake that is restricted from sale. Locks can be decaying or perpetual and are managed separately from Buy, Sell, and Swap.</dd>
  </div>
</dl>

<h2 id="m" class="glossary-letter">M</h2>
<dl class="glossary-section" aria-labelledby="m">
  <div class="glossary-entry">
    <dt id="mev-shield"><a class="glossary-term-link" href="#mev-shield">MEV Shield</a></dt>
    <dd>A Bittensor-specific signed extension that protects supported transactions from maximal extractable value. The confirmation screen shows whether it is active.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="multisig"><a class="glossary-term-link" href="#multisig">Multisig</a></dt>
    <dd>An account that requires a configured number of signatory approvals before an operation can complete.</dd>
  </div>
</dl>

<h2 id="n" class="glossary-letter">N</h2>
<dl class="glossary-section" aria-labelledby="n">
  <div class="glossary-entry">
    <dt id="network-fee"><a class="glossary-term-link" href="#network-fee">Network fee</a></dt>
    <dd>TAO charged by the network for processing a transaction. Always check both the fee and fee payer before signing.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="netuid"><a class="glossary-term-link" href="#netuid">Netuid</a></dt>
    <dd>The numeric identifier of a Bittensor subnet.</dd>
  </div>
</dl>

<h2 id="o" class="glossary-letter">O</h2>
<dl class="glossary-section" aria-labelledby="o">
  <div class="glossary-entry">
    <dt id="on-behalf-of"><a class="glossary-term-link" href="#on-behalf-of">On behalf of</a></dt>
    <dd>The real account whose funds, stake, or on-chain state will change in a proxy operation.</dd>
  </div>
</dl>

<h2 id="p" class="glossary-letter">P</h2>
<dl class="glossary-section" aria-labelledby="p">
  <div class="glossary-entry">
    <dt id="partial-execution"><a class="glossary-term-link" href="#partial-execution">Partial execution</a></dt>
    <dd>Completion of only the portion of a staking action that still satisfies its price limit. The remaining stake stays in the source position.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="passkey"><a class="glossary-term-link" href="#passkey">Passkey</a></dt>
    <dd>An unlock method based on WebAuthn: Touch ID, Windows Hello or a hardware security key. Taoswap Wallet uses it as an alternative to entering the wallet password.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="pending-operation"><a class="glossary-term-link" href="#pending-operation">Pending operation</a></dt>
    <dd>A multisig or delayed proxy action that needs another approval, a waiting period, or execution. Continue it from the Pending tab.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="perpetual-lock"><a class="glossary-term-link" href="#perpetual-lock">Perpetual lock</a></dt>
    <dd>A locked stake position that does not decay until its mode is changed.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="personal-relay"><a class="glossary-term-link" href="#personal-relay">Personal relay</a></dt>
    <dd>One of your signing accounts used to submit a protected staking transaction. It needs enough available TAO to pay its network fee.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="polkadot-vault"><a class="glossary-term-link" href="#polkadot-vault">Polkadot Vault</a></dt>
    <dd>An app, formerly Parity Signer, that turns an offline phone into a QR signing device. See <a href="/accounts/polkadot-vault">Polkadot Vault Accounts</a>.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="popup"><a class="glossary-term-link" href="#popup">Popup</a></dt>
    <dd>The wallet mode that opens from the browser toolbar and closes when it loses focus.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="price-impact"><a class="glossary-term-link" href="#price-impact">Price impact</a></dt>
    <dd>The estimated effect an action has on the execution price. A larger action can have a larger impact.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="proxy"><a class="glossary-term-link" href="#proxy">Proxy</a></dt>
    <dd>A Substrate relationship that lets a delegate perform permitted actions for a real account without access to the real account's private key.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="proxy-type"><a class="glossary-term-link" href="#proxy-type">Proxy type</a></dt>
    <dd>The on-chain rule that limits which actions a proxy can perform, such as Any, Staking, or Governance.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="pure-proxy"><a class="glossary-term-link" href="#pure-proxy">Pure Proxy</a></dt>
    <dd>A seedless on-chain account controlled entirely through proxy relationships. If every valid controller is lost or removed, access can be lost permanently.</dd>
  </div>
</dl>

<h2 id="r" class="glossary-letter">R</h2>
<dl class="glossary-section" aria-labelledby="r">
  <div class="glossary-entry">
    <dt id="raw-call"><a class="glossary-term-link" href="#raw-call">Raw call</a></dt>
    <dd>Hex-encoded call data used by advanced transaction flows such as Custom Extrinsic or a multisig Raw operation. Do not submit raw data unless you can verify what it does.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="real-account"><a class="glossary-term-link" href="#real-account">Real account</a></dt>
    <dd>The account whose funds, stake, or on-chain state changes when a delegate uses a proxy.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="relay"><a class="glossary-term-link" href="#relay">Relay</a></dt>
    <dd>An account or service that submits a supported protected staking transaction. A personal relay needs enough available TAO for its fee.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="rpc-endpoint"><a class="glossary-term-link" href="#rpc-endpoint">RPC endpoint</a></dt>
    <dd>A blockchain node address used by the wallet to read chain data and submit transactions.</dd>
  </div>
</dl>

<h2 id="s" class="glossary-letter">S</h2>
<dl class="glossary-section" aria-labelledby="s">
  <div class="glossary-entry">
    <dt id="seed-phrase"><a class="glossary-term-link" href="#seed-phrase">Seed phrase</a></dt>
    <dd>An ordered list of recovery words for a software account. Anyone with the phrase can control the account.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="sell"><a class="glossary-term-link" href="#sell">Sell</a></dt>
    <dd>The wallet action that removes stake from a subnet position, subject to locks, price protection, and chain minimums.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="side-panel"><a class="glossary-term-link" href="#side-panel">Side Panel</a></dt>
    <dd>The wallet mode that stays open beside the current browser page.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="signatory"><a class="glossary-term-link" href="#signatory">Signatory</a></dt>
    <dd>A member account that can approve or initiate an operation for a multisig.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="signer"><a class="glossary-term-link" href="#signer">Signer</a></dt>
    <dd>The account or device that produces the signature for an operation. The signer can differ from the account whose funds or stake change.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="signing-as"><a class="glossary-term-link" href="#signing-as">Signing as</a></dt>
    <dd>The account or device that will produce the signature for the current operation.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="slippage-tolerance"><a class="glossary-term-link" href="#slippage-tolerance">Slippage tolerance</a></dt>
    <dd>The maximum price movement accepted for a market-sensitive staking action.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="software-account"><a class="glossary-term-link" href="#software-account">Software account</a></dt>
    <dd>An account whose seed is stored inside the wallet's encrypted vault. It can sign after password or passkey authentication.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="ss58"><a class="glossary-term-link" href="#ss58">SS58</a></dt>
    <dd>The address format used by Substrate-based networks. Bittensor addresses use SS58 prefix 42.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="staked-position"><a class="glossary-term-link" href="#staked-position">Staked position</a></dt>
    <dd>Stake held by one account on a subnet. A position can contain entries for more than one validator or hotkey.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="staking"><a class="glossary-term-link" href="#staking">Staking</a></dt>
    <dd>Using TAO to buy a subnet position associated with a validator or hotkey. A position can later be sold or swapped, subject to chain rules, price protection, and locked amounts.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="subnet"><a class="glossary-term-link" href="#subnet">Subnet</a></dt>
    <dd>An independent network within Bittensor. Each subnet has its own netuid, token, validators, miners, and market data.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="swap"><a class="glossary-term-link" href="#swap">Swap</a></dt>
    <dd>The wallet action that moves stake between subnets or validators without first returning to the normal Send flow.</dd>
  </div>
</dl>

<h2 id="t" class="glossary-letter">T</h2>
<dl class="glossary-section" aria-labelledby="t">
  <div class="glossary-entry">
    <dt id="tao"><a class="glossary-term-link" href="#tao">TAO</a></dt>
    <dd>The native token of Bittensor. It is used for transfers, staking, and network fees.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="testnet"><a class="glossary-term-link" href="#testnet">Testnet</a></dt>
    <dd>A development network where assets do not represent Finney TAO. Testnet options require Developer Mode in Taoswap Wallet.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="threshold"><a class="glossary-term-link" href="#threshold">Threshold</a></dt>
    <dd>The number of signatory approvals required for a multisig operation. A 2-of-3 multisig has three signatories and a threshold of two.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="transfer-stake"><a class="glossary-term-link" href="#transfer-stake">Transfer Stake</a></dt>
    <dd>A multisig operation that moves stake to another coldkey. It is different from Swap, which moves stake between subnets or validators.</dd>
  </div>
</dl>

<h2 id="u" class="glossary-letter">U</h2>
<dl class="glossary-section" aria-labelledby="u">
  <div class="glossary-entry">
    <dt id="unstake"><a class="glossary-term-link" href="#unstake">Unstake</a></dt>
    <dd>The multisig name for removing stake. It corresponds to Sell in the main staking flow.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="uos"><a class="glossary-term-link" href="#uos">UOS</a></dt>
    <dd>Universal Offline Signing, the QR protocol used to exchange transaction payloads and signatures with Polkadot Vault.</dd>
  </div>
</dl>

<h2 id="v" class="glossary-letter">V</h2>
<dl class="glossary-section" aria-labelledby="v">
  <div class="glossary-entry">
    <dt id="validator"><a class="glossary-term-link" href="#validator">Validator</a></dt>
    <dd>The hotkey selected to receive stake on a subnet. One subnet position can contain entries for several validators.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="vault"><a class="glossary-term-link" href="#vault">Vault</a></dt>
    <dd>The encrypted container that stores private accounts, permissions, settings, and wallet-managed relationships. See <a href="/security-model">Security Model</a>.</dd>
  </div>
</dl>

<h2 id="w" class="glossary-letter">W</h2>
<dl class="glossary-section" aria-labelledby="w">
  <div class="glossary-entry">
    <dt id="watchlist"><a class="glossary-term-link" href="#watchlist">Watchlist</a></dt>
    <dd>The saved group of subnets you follow in Discover. The watchlist-only filter hides other subnets without changing their chain data.</dd>
  </div>
  <div class="glossary-entry">
    <dt id="watch-only-account"><a class="glossary-term-link" href="#watch-only-account">Watch-only account</a></dt>
    <dd>An address the wallet can display without a local signing key or signing route. It can receive funds and show positions but cannot sign directly.</dd>
  </div>
</dl>

</div>
