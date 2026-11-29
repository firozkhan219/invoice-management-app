"use strict";
/*
 * Invoice Management (offline edition) - Reset Password.
 * Installed next to the app and started from the "Reset Invoice Management Password" Start menu shortcut
 * (runtime\node.exe reset-password.cjs). For a forgotten password: the offline edition cannot send emails.
 * The new password is typed hidden and only its bcrypt hash is stored; that account's sign-ins are ended.
 * Data: %LOCALAPPDATA%\Invoice Management\data\invoice.db (or INVOICE_DATA_DIR).
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");

const dataDir = process.env.INVOICE_DATA_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), "Invoice Management", "data");
const database = path.join(dataDir, "invoice.db");

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (text) => {
        if (text.includes(question)) rl.output.write(text);
        else if (text !== "\r\n" && text !== "\n") rl.output.write("*");
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function finish(message, code) {
  console.log("\n" + message);
  if (process.stdin.isTTY) await ask("\nPress Enter to close...");
  process.exit(code);
}

async function main() {
  console.log("\n  Invoice Management - Reset Password\n");
  if (!fs.existsSync(database)) return finish("No Invoice Management data was found on this computer.", 1);

  const db = new DatabaseSync(database);
  db.exec("PRAGMA busy_timeout = 5000;");
  const users = db.prepare("SELECT id, email, name, totp_enabled_at FROM users ORDER BY created_at").all();
  if (users.length === 0) return finish("There are no accounts yet. Open Invoice Management and create one.", 0);

  console.log("  Accounts on this computer:");
  users.forEach((user, index) => console.log(`    ${index + 1}. ${user.email}${user.name ? "  (" + user.name + ")" : ""}`));
  const choice = (await ask(`\n  Which account? Type its number (1-${users.length}): `)).trim();
  const user = users[Number(choice) - 1];
  if (!user) return finish("No account was chosen. Nothing was changed.", 1);

  console.log(`\n  New password for ${user.email}`);
  const password = await ask("  New password (at least 10 characters): ", true);
  if (password.length < 10 || password.length > 128) return finish("The password must be 10 to 128 characters. Nothing was changed.", 1);
  const again = await ask("  Type the new password again: ", true);
  if (again !== password) return finish("The two passwords did not match. Nothing was changed.", 1);

  let turnOffTwoFactor = false;
  if (user.totp_enabled_at) {
    const answer = (await ask("  Two-factor sign-in is on. Turn it off too (only if the phone/app is lost)? (y/N): ")).trim().toLowerCase();
    turnOffTwoFactor = answer === "y" || answer === "yes";
  }

  const hash = await bcrypt.hash(password, 12);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
  if (turnOffTwoFactor) {
    db.prepare("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_recovery_codes = NULL WHERE id = ?").run(user.id);
  }
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
  db.close();
  return finish(`  Password changed for ${user.email}${turnOffTwoFactor ? " and two-factor sign-in turned off" : ""}.\n  Open Invoice Management and sign in with the new password.`, 0);
}

main().catch((error) => finish("Could not reset the password: " + (error && error.message ? error.message : String(error)), 1));
