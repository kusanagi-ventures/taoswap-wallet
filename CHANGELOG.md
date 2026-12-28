# Changelog

## 0.6.9 (2026-12-28)

- When the wallet could not see how a transaction ended, the next one of that account takes its place in line, or waits until the network has settled it. When the earlier one may have gone through, the wallet says so once, so that you check your balance first.
- A transaction that the network refused in a block is checked with a second node before the account moves on. The privacy page says which node is asked, and when.
- A shielded transaction is followed block by block to the end of its time, whether your computer sleeps or the node stalls. The wallet says when no block took it in time, and when it may have gone through.
- What the node refuses is said in the language of the wallet, with what to check before you send it again.
- The names of the recommended validators show on their own keys alone, in the lists, in the review and in a site's request: any other key shows its address.
- The forms that send, stake, lock and start a multisig operation ask again every five seconds for what a slow node did not give them, and keep what you typed. What is not read yet shows as such, never as zero.
- Every other screen asks again for a balance it did not get, and an approval that waited for one goes on once it is read.
- A review holds while the network fee moves a little: the wallet signs at a fee up to a tenth over the one you reviewed, and asks you to review again beyond that. A maximum transfer sends what the fee of that moment leaves.
- A transaction confirmed again from the same screen while it is under way is followed to its end.
- A screen that you leave while it adds, imports or removes an account no longer moves what you opened since.
- The links of a transaction lead to the network it was sent to, whatever the wallet is on by its end.
- The sheet of a running transaction stays closed once you close it, and a refused export says so in its own sheet alone.
- The fee of a new Pure Proxy stays when you pick again the signatory or the mode already chosen.
- The Enter key confirms a multisig action or an announcement only when its button can be pressed.
- The names, addresses and amounts that you type in the full-screen wallet are not kept by the browser with the session of its tab.
- While a Ledger waits for your approval, the wallet says so.

## 0.6.8 (2026-12-27)

- Touch ID or Windows Hello opens the wallet and confirms your transactions, in the popup too: one touch turns it on, and it asks by itself when you open the wallet. The wallet offers it once, after your password, and Settings, Security has it at any time.
- A passkey can be kept in Google Password Manager, from Chrome 153.
- The wallet opens full screen, in a tab of its own, from the button beside the menu of the home screen or from the lock screen: your account and its actions stay on the left, what you open shows on the right.
- Root dividends are claimed from the wallet: on the home screen, their row opens your validators with what a claim would pay now for each, and a claim stakes it on root with the same validator. The review says when it costs more than it pays, and what it leaves to the basket's other holders. The wallet does not sign a claim that would take nothing, or that pays over 1% less than you reviewed. A proxy or a multisig can claim too, without that last check when the claim is executed later.
- The wallet, opened or unlocked again, or as you leave the screen that sent it, tells you of each transaction that you have not seen the end of, by what you reviewed and when you started it: still running, done or failed. One whose outcome is not known can be checked from there.
- The review of a transaction stays up until its end, which tells what you sent.
- An amount that you type to sell or to swap stays as you typed it, as it does for a purchase: while your positions are read, when you pick another validator, and once you empty the box.
- The flip arrow of the staking form exchanges the two amounts only when it changes what you sell, and brings a purchase back as you set it when you press it twice.
- Opened by Swap, the staking form takes an amount as soon as it knows what you hold.
- A transaction that places a limit order prints its terms before you approve it: what it waits for, the amount, the account that signs it, the subnet, the validator, the limit price, the worst price it accepts, its expiry, its fee and who receives it, and who can execute it. A fee, or a sale of your whole position, has a warning of its own.
- Before you approve, every part of an argument prints on a line of its own, twelve at most, then how many the details hold: the children of a validator, the calls of a batch, the call that a proxy carries.
- The popup shows your figures sooner, and a site's request its card, when the browser had put the wallet to sleep.
- The tab that asks for your passkey shows what it waits for, and why a passkey was refused.
- A request that is already closed says so in your language, and so do the tab of a passkey, the checks of a proxy and of an address, and the QR codes.
- The review says when your order alone moves the price past the limit you typed, and whether the network will refuse it or make only part of it.
- The announcement or the new Pure Proxy of an order that goes through after the wallet has locked is there once you unlock it.
- Locking the wallet locks every window that shows it, at once, and amounts hidden in one are hidden in all.
- A lock holds, whatever the wallet was writing when it fell: a change that it cuts short is found whole at the next unlock, or not made at all.
- The unit of a limit price reads in its order with every subnet's symbol, those written from right to left included.

## 0.6.7 (2026-12-26)

- An open short or long counts in the total for what closing it now would return, as the network quotes it.
- The review of a partial unstake says when the network unstakes the rest too, and how much that is.
- A swap to another subnet takes your price tolerance when it changes validator too.
- A multisig that unstakes a whole position counts its price tolerance from where the sale leaves the price.
- Swapping every position of a subnet at once counts the tolerance for the last one after the others have moved the prices.
- Selling or swapping every position of a subnet through a proxy either goes through whole or leaves everything as it was.
- Send TAO lists the accounts a proxy may really send for, and signs with the proxy whose type allows it.
- A position worth less than the minimum stake can be sold whole from its own screen, alone or picked beside others.
- A purchase filled with the maximum stays at the maximum when you pick another subnet.
- The maximum no longer replaces an amount that you type while a purchase opens or reads its fees, nor comes back once you empty the box.
- A sale of every position reached with the flip arrow shows what it pays and its price impact for all that it sells, and its price limit is set for the whole sale.
- When you pick another account, or act for one, a sale is filled with what that account holds, never with the amount of the one before.
- The wallet follows a network upgrade within a block, and a site's request is read with the runtime it is signed for.
- A stake through a proxy with a delay lists the deposit its announcement reserves, and is not signed when the proxy cannot pay it.
- Closing the approval window on its QR step ends the signature at once.
- A multisig call that a site builds shows the multisig as the account it comes from, and the deposit it reserves on you.
- The card of a payment, a stake, a short, a long or a message to sign shows the signer, the recipient and each validator at the end of their line, with the copy button before them.
- The card of a stake, a short or a long names a validator of the root network, or one that the account already stakes with, as its owner did on chain. An account without a name shows its address once.
- A validator's name is the one its own owner wrote, on the network you are on, and is asked again when it could not be read.
- A new multisig operation is named in your language, and shows every proxy the multisig may act through.
- Before you approve a sale on a site, the wallet names each subnet where a lock holds your stake, in your language, whether the sale is direct, in a batch, or through a proxy or a multisig.
- A site that lists the wallets of your browser shows this one as Taoswap.
- A site's request to buy alpha and burn it shows its price limit in TAO per alpha.
- A Ledger that stops answering before a signature is let go after 20 seconds, and your next request reaches it.
- The network named in the quick controls is the one your endpoint serves, a custom endpoint included.
- An auto-lock delay of zero is saved as one minute, the shortest.
- An address with a wrong character, or of another network, is refused as you type it, and an amount can be typed as .8 or 8.
- A subnet's page shows a dash for the validators and miners it could not count, and counts them again at the next opening.
- The review of a purchase or a sale names your available TAO, not the root subnet.
- A rotating account is quoted the fee it pays: its registration counts in its first transaction alone.
- The badges of a subnet and of its owner open only the site they name: GitHub, Discord, or a website in https.
- The name of a subnet, its owner or a validator shows without hidden characters, and one that reads as an address gives way to the real one.
- A request that can place a limit order, a message or a transaction, says so before it is signed, and waits for you to confirm that you are placing one.
- A node whose description of the network contradicts itself is refused, in a sentence that says so.
- What you approve is what you reviewed: if the network reads your transaction otherwise by then, the wallet asks you to review it again.
- A site's request whose call cannot be read whole, or by the runtime it names, shows no call and cannot be approved.
- The limit price you type for a stake is the one you sign, to its ninth decimal. A price or a tolerance that the form cannot take says why, and holds the order back.
- An order that the network leaves without an answer for 30 seconds is dropped before it is sent, and says so: it cannot go out later, behind the one you ask again. If it was already on its way, the wallet says that it does not know the outcome.
- An order that is not sent yet is dropped when the wallet locks, by hand or by the auto-lock, and says that nothing was sent. It is dropped too when the wallet is deleted, changes its password or its network, or loses the account that signs.
- Importing a multisig setup adds a Pure Proxy only when the network says that this multisig controls it. The wallet names the ones it leaves out, with the reason, and whoever else controls the ones it adds.
- An operation or an announcement shared with a multisig setup is described from its call, by your own wallet.
- An announcement made from another wallet waits the delay of its proxy, and names its call only once your wallet knows it.
- Delete Wallet and Change Password say what the browser can keep of a wallet, and what to do about it.
- A private key copied from a Bittensor keyfile imports as its own account in seven cases out of eight: check the address shown before you save.
- The review of a swap from the root network writes its limit price in TAO per alpha, the unit you typed it in, as do those of a purchase and a sale.
- Developer Mode whose time ran out while the wallet was locked ends when you unlock it.
- The tab that asks for your passkey can be seen: it was black behind the browser's window.

## 0.6.6 (2026-12-25)

- The signing screen lists every call of a request, whatever carries it, each amount and limit in its own unit, and names the account whose funds move.
- Selling basket shares shows how many it takes and the least it brings, and closing a long with TAO of your balance shows the most it takes.
- The review of a trade shows its limit price, and says so when a cost cannot be read.
- Quotes, price limits and minimums follow the runtime's own arithmetic.
- The wallet computes itself what a swap returns: the node is no longer asked to quote the subnet and the amount as they are typed.
- The node that prices an order no longer reads it: a fee is asked without its account, subnet, amount or limit.
- An account whose locked alpha backs a long can sell and swap the alpha that stays free.
- An amount can be typed or pasted with a comma or a point, its unit and its exponent.
- Destroying a Pure Proxy lists what it still holds, and handing one over to another multisig takes one transaction.
- Proxy and multisig screens show every deposit, taken or returned, and each delegate's own announcements.
- The total counts reserved deposits and root dividends, and a balance that could not be read shows a dash.
- Discover's market cap counts the alpha in circulation at the chain's moving price.
- The extension opens at once when the node or TAO's price does not answer, and refreshes balances, stakes and prices only while it is shown.
- The wallet locks after the delay you chose, counted from your last action.

## 0.6.5 (2026-12-21)

- Signing a short or a long shows its subnet, the collateral it locks, what it borrows and how it can be lost.
- What an account owns in its open shorts and longs counts in the total, and the home lists each position.
- The signing screen lists every transaction of a batch.
- The warning before removing a multisig names its open positions and follows the wallet's language.

## 0.6.4 (2026-12-20)

- TAO's symbol is drawn as its logo everywhere in the wallet.
- The extension's name becomes Taoswap: Bittensor Wallet.

## 0.6.3 (2026-12-20)

- Sites can have the wallet sign transactions: 0.6.2 refused them with "Request failed.".

## 0.6.2 (2026-12-15)

- First public version.
