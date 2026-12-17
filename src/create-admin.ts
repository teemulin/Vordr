import { readFileSync } from "node:fs";
import { createAdministrator, initializeAdministratorTable } from "./auth/administrator.js";
import { databaseConfig } from "./config/database.js";
import { openDatabase } from "./database/index.js";

async function main(): Promise<void> {
  if (process.stdin.isTTY) {
    throw new Error("Provide the password on standard input, not as a command-line argument");
  }

  const password = readFileSync(0, "utf8").replace(/\r?\n$/, "");
  const database = openDatabase(databaseConfig.path);
  try {
    initializeAdministratorTable(database);
    if (!await createAdministrator(database, password)) {
      throw new Error("An administrator account already exists");
    }
    process.stdout.write("Administrator account created.\n");
  } finally {
    database.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Administrator setup failed"}\n`);
  process.exitCode = 1;
});
