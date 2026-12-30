import { Redis } from "@upstash/redis";
import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "~/prisma/contract.d.js";
import contractJson from "~/prisma/contract.json";
import { env } from "~/env";

const createClient = () =>
  postgres({
    url: env.DATABASE_URL,
    contract: contractFromJson<Contract>(contractJson),
  });

const globalForDB = globalThis as unknown as {
  redis?: Redis;
  prisma?: ReturnType<typeof createClient>;
};
export const db = globalForDB.prisma ?? createClient();
export const cache =
  globalForDB.redis ??
  new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
  });

if (env.NODE_ENV !== "production") {
  globalForDB.prisma = db;
  globalForDB.redis = cache;
}

export type Database = typeof db;
