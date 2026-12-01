import { zodToJsonSchema } from "zod-to-json-schema";
import { writeFileSync, mkdirSync } from "node:fs";
import { Dump, PdbEnvelope } from "../src/index.js";

/**
 * Generates the JSON Schema for both contracts. CI runs this and diffs the
 * output — the schema is never hand-written, so format changes are always
 * visible in the zod source that produced them.
 */
mkdirSync("schema", { recursive: true });
writeFileSync("schema/dump.schema.json", JSON.stringify(zodToJsonSchema(Dump), null, 2));
writeFileSync("schema/records.schema.json", JSON.stringify(zodToJsonSchema(PdbEnvelope), null, 2));
console.log("schema/dump.schema.json + schema/records.schema.json written");
