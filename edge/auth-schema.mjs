import { DatabaseSync } from "node:sqlite";
import { getMigrations } from "better-auth/db/migration";
import { passkey } from "@better-auth/passkey";
import { magicLink } from "better-auth/plugins";
const { compileMigrations } = await getMigrations({
  database: new DatabaseSync(":memory:"),
  rateLimit: { enabled: true, storage: "database" },
  plugins: [passkey(), magicLink({ sendMagicLink: async () => {} })],
});
console.log(await compileMigrations());
console.log(
  'CREATE TABLE identities (subject TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE, learner INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE);',
);
