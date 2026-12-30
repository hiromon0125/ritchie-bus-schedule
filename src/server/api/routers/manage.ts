import { z } from "zod";
import { adminProcedure, createTRPCRouter, publicProcedure } from "../trpc";

export const manageRouter = createTRPCRouter({
  isManager: publicProcedure
    .input(
      z.object({
        userId: z.string(),
      }),
    )
    .query(({ ctx, input }) => ctx.db8.orm.public.Manager.where(input).first()),
  getAllManagers: adminProcedure.query(async ({ ctx }) => {
    return await ctx.db8.orm.public.Manager.all();
  }),
  flushAllCache: adminProcedure.input(z.number()).mutation(async ({ ctx }) => {
    const allKeys = await ctx.cache.keys("*");
    const result = await ctx.cache.del(...allKeys);
    return result;
  }),
});
