import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "~/prisma8/contract.d.js";
import contractJson from "~/prisma8/contract.json";
import { env } from "~/env";

const createClient = () =>
  postgres({
    url: env.DATABASE_URL,
    contract: contractFromJson<Contract>(contractJson),
  });

const globalForDB = globalThis as unknown as {
  prisma8?: ReturnType<typeof createClient>;
};
export const db8 = globalForDB.prisma8 ?? createClient();
if (env.NODE_ENV !== "production") globalForDB.prisma8 = db8;
