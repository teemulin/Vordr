import { hash } from "@node-rs/argon2";
import type { DatabaseSync } from "node:sqlite";

export const MAX_PASSWORD_LENGTH = 128;

export function initializeAdministratorTable(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS administrator (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL
    ) STRICT
  `);
}

export function getAdministratorHash(database: DatabaseSync): string | undefined {
  const row = database.prepare("SELECT password_hash FROM administrator WHERE id = 1").get();
  if (!row) {
    return undefined;
  }
  if (typeof row.password_hash !== "string") {
    throw new Error("Invalid stored administrator password hash");
  }
  return row.password_hash;
}

export async function createAdministrator(database: DatabaseSync, password: string): Promise<boolean> {
  const length = [...password].length;
  if (length < 12 || length > MAX_PASSWORD_LENGTH || /\r|\n/.test(password)) {
    throw new Error(`Password must be 12–${MAX_PASSWORD_LENGTH} characters on one line`);
  }

  const passwordHash = await hash(password);
  const result = database.prepare(`
    INSERT INTO administrator (id, password_hash) VALUES (1, ?)
    ON CONFLICT (id) DO NOTHING
  `).run(passwordHash);
  return result.changes === 1;
}
