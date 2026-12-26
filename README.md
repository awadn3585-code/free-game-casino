# Free Game Casino

The current app uses Firebase Authentication, Cloud Functions, and Firestore.
The wallet and game result are managed by Cloud Functions; browser clients can
read their own wallet but cannot change wallet balances or transaction records.
The wallet contains virtual points only. Cash or cryptocurrency deposits and
withdrawals are not implemented.

The available games are a prize wheel, European roulette, three-reel slots,
blackjack, baccarat, and single-player video poker (Jacks or Better). Wagers
and payouts are validated and calculated by Cloud Functions, then recorded in
the transaction ledger. Blackjack and video poker sessions are stored on the
server so a player can resume an unfinished hand after reloading the page.

## Deploy the backend

1. Install the Firebase CLI and select the Firebase project configured in
   `index.html`:

   ```sh
   firebase login
   firebase use --add
   ```

2. Ensure Firestore is enabled and upgrade the Firebase project to the
   Blaze plan, which is required to deploy Cloud Functions.
3. From the repository root, deploy the functions and restrictive Firestore
   rules:

   ```sh
   firebase deploy --only functions,firestore:rules
   ```

4. Keep the existing static site hosting. The page calls functions in
   `us-central1`; deploy the page after these changes so users stop writing
   balances directly from the browser.

New wallets receive 1,000 virtual points once. Existing `users/{uid}` point
values are not migrated or trusted by the new backend. Review any existing
balances before deployment; do not treat them as cash or as a verified ledger.
