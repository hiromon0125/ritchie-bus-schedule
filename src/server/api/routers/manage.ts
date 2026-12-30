import { z } from "zod";
import { adminProcedure, createTRPCRouter, publicProcedure } from "../trpc";

export const manageRouter = createTRPCRouter({
  isManager: publicProcedure
    .input(
      z.object({
        userId: z.string(),
      }),
    )
    .query(({ ctx, input }) => ctx.db.orm.public.Manager.where(input).first()),
  getAllManagers: adminProcedure.query(async ({ ctx }) =>
    ctx.db.orm.public.Manager.all(),
  ),
  flushAllCache: adminProcedure.input(z.number()).mutation(async ({ ctx }) => {
    const allKeys = await ctx.cache.keys("*");
    return await ctx.cache.del(...allKeys);
  }),
});
