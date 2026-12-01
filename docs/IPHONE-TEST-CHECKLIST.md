# iPhone test checklist

Run this on a real iPhone, in Safari, against the staging address first and then production. It covers what automated tests cannot: the Home Screen app, Face ID, the keyboard, notifications and real offline use. It takes about 20 minutes.

Write down the iPhone model and iOS version at the top of your notes. iOS 16.4 or later is needed for notifications.

## Install

- [ ] Open the address in Safari. Tap **Share**, then **Add to Home Screen**. The icon is the BudgetBook logo, not a screenshot.
- [ ] Open it from the Home Screen. A splash screen shows, then the app opens with no Safari address bar.
- [ ] Nothing hides under the notch, the Dynamic Island or the home indicator, in portrait and landscape.
- [ ] Light and dark mode follow the phone (**Settings > Display & Brightness**), and the status bar stays readable in both.

## Everyday use

- [ ] Sign in. Tap **Quick Add**: the number keypad opens for the amount, and the sheet stays above the keyboard.
- [ ] Add an expense, an income, a transfer and a card purchase. Each shows on the dashboard right away.
- [ ] The date and category pickers open the iPhone wheel. Long account names do not push anything off the screen.
- [ ] Attach a receipt with the camera, then open it again from the transaction.
- [ ] Scroll the transactions list fast with 50 or more transactions. It stays smooth.
- [ ] Reports: switch periods and download a PDF and an Excel file. They open in the Files app or the share sheet.

## Offline

- [ ] Turn on **Airplane Mode**. Close the app fully (swipe it away) and open it again. It opens with all your data.
- [ ] Add two transactions offline. The sync status says they are waiting.
- [ ] Turn Airplane Mode off. Within a minute the status says **Synced**, and the transactions appear on another device.
- [ ] Change the same transaction's amount on the iPhone (offline) and on your PC. When the iPhone reconnects, the Sync Center asks you which version to keep. Nothing changes until you choose.

## App lock and Face ID

- [ ] **Settings > App lock > Set a PIN.** Close the app and open it: it asks for the PIN, and nothing of your data shows behind the lock screen.
- [ ] Turn on **Unlock with Face ID or Touch ID**. iOS asks for Face ID once. Close and reopen the app, tap the Face ID button: it unlocks.
- [ ] With **Lock: After 1 minute**, switch to another app for over a minute, then come back. It is locked.
- [ ] With **Lock: Every time I leave the app**, the app switcher (swipe up and hold) shows the lock screen, not your figures. (With a longer time, iOS may still show the last screen there until the app locks.)
- [ ] Enter a wrong PIN 5 times. You are asked to sign in again with your username and account PIN, and your unsynced changes are still there after you sign in.

## Notifications (if you set up reminders)

- [ ] **Settings > Reminders > Turn on notifications.** iOS asks for permission.
- [ ] Add a card with a payment due tomorrow. A reminder arrives on the lock screen within the hour, and tapping it opens the app.

## Import and backup

- [ ] **Settings > Import a statement.** Choose a CSV saved in the Files app (for example one emailed from your bank). The columns are matched, and the rows look right.
- [ ] **Settings > Backup and restore > Download backup.** The share sheet offers **Save to Files**.

## If something fails

Take a screenshot, note the step, the iPhone model and the iOS version, and send them to me. Safari's developer tools need a Mac, so screenshots and the exact steps are the most useful thing you can send.
