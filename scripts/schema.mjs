// db/schema.sql is the source (paste it into the Supabase SQL editor); this embeds it for PGlite.
import { readFileSync, writeFileSync } from "node:fs";

writeFileSync("src/server/schema-sql.ts", `// Generated from db/schema.sql by scripts/schema.mjs. Don't edit.\nexport const SCHEMA_SQL = ${JSON.stringify(readFileSync("db/schema.sql", "utf8"))};\n`);
console.log("Wrote src/server/schema-sql.ts");
