// Prints OWNER_PASSWORD_HASH. Reads the password from stdin so it stays out of shell history.
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let muted = false;
const write = rl._writeToOutput?.bind(rl);
rl._writeToOutput = s => { if (!muted) write?.(s); };
rl.question("Owner password (16+ characters, input hidden): ", password => {
  rl.close();
  process.stdout.write("\n");
  if (password.length < 16 || password.length > 256) {
    console.error("Use 16 to 256 characters.");
    process.exit(1);
  }
  // Must match deriveCodeHash() in src/security.ts (100,000 is the Workers PBKDF2 limit).
  const salt = "salt_" + randomBytes(16).toString("hex");
  console.log(`OWNER_PASSWORD_HASH=${salt}:${pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("base64url")}`);
});
muted = !!process.stdin.isTTY;
