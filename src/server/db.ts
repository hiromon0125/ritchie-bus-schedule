import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "~/prisma/contract.d.js";
import contractJson from "~/prisma/contract.json";
import { Redis } from "@upstash/redis";
import { env } from "~/env";

const createRedisClient = () =>
  new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
  });

const createPrismaClient = () =>
  postgres({
    url: env.DATABASE_URL,
    contract: contractFromJson<Contract>(contractJson),
    middleware:
      env.NODE_ENV === "development"
        ? [
            {
              name: "query-log",
              familyId: "sql",
              beforeEncode(plan) {
                console.log("prisma:query", plan.sql);
              },
            },
          ]
        : [],
  });

const globalForDB = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
  redis: ReturnType<typeof createRedisClient> | undefined;
};

export const cache = globalForDB.redis ?? createRedisClient();
export const db = globalForDB.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") globalForDB.prisma = db;
if (env.NODE_ENV !== "production") globalForDB.redis = cache;

export type Database = typeof db;
