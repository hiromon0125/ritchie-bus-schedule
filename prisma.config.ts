import "dotenv/config";
import { definePrismaConfig } from "prisma/config";
import {
  defineConfig as definePostgresConfig,
  postgres15,
  postgresDriver,
} from "@prisma/orm-postgres/config";
export default definePrismaConfig({
  orm: definePostgresConfig({
    contract: {
      path: "prisma/schema.prisma",
      requiredCapabilities: [...postgres15, ...postgresDriver],
    },
    output: "src/prisma",
    db: {
      connection: process.env.DATABASE_URL,
    },
  }),
});
