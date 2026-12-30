import { requiredRow, rethrowMutationError } from "~/server/mutationErrors";
import type { Database } from "~/server/db";
import { z } from "zod";
import type { Bus, Stops, BusOperatingDay } from "~/server/models";
import {
  adminProcedure,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import { LONG_CACHE_TIME_OPTION, type ThenArg } from "../cacheUtil";

type BusDetails = ThenArg<ReturnType<typeof getBusById>>;

async function getBusById(
  db: Database,
  params: {
    id: number;
    includeStops: boolean;
    includeDays: boolean;
    isVisible?: boolean;
    throwIfNotFound: boolean;
  },
): Promise<
  (Bus & { stops?: Stops[]; operatingDays?: BusOperatingDay[] }) | null
> {
  const q = db.orm.public.Bus.where({ id: params.id }).with(
    (q) =>
      params.isVisible !== undefined &&
      q.where({ isVisible: params.isVisible }),
  );
  const bus = await q
    .with((q) => params.includeStops && q.include("stops"))
    .with((q) => params.includeDays && q.include("operatingDays"))
    .first();
  if (!bus && params.throwIfNotFound)
    throw new Error(`Bus with ID ${params.id} not found`);
  return bus;
}

export const busRouter = createTRPCRouter({
  getAll: publicProcedure
    .input(
      z
        .object({
          isVisible: z.boolean().default(true).optional(),
        })
        .default({
          isVisible: true,
        }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `bus:all:${input.isVisible ? "vis" : "inv"}`;
      const cache = await ctx.cacheGet<Bus[]>(cacheKey);
      if (cache) return cache;
      const buses = await ctx.db.orm.public.Bus.with(
        (q) =>
          input.isVisible !== undefined &&
          q.where({ isVisible: input.isVisible }),
      )
        .orderBy((b) => b.id.asc())
        .all();
      return await ctx.cacheSetReturn(cacheKey, buses, LONG_CACHE_TIME_OPTION);
    }),
  getAllID: publicProcedure
    .input(
      z
        .object({
          isVisible: z.boolean().default(true).optional(),
        })
        .default({
          isVisible: true,
        }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `bus:all:id:${input.isVisible ? "vis" : "inv"}`;
      const cache = await ctx.cacheGet<number[]>(cacheKey);
      if (cache) return cache;
      const busIds = ctx.db.orm.public.Bus.with(
        (q) =>
          input.isVisible !== undefined &&
          q.where({ isVisible: input.isVisible }),
      )
        .select("id")
        .all()
        .toArray()
        .then((buses) => buses.map((b) => b.id));
      return ctx.cacheSetReturn(cacheKey, busIds, LONG_CACHE_TIME_OPTION);
    }),
  getByID: publicProcedure
    .input(
      z.object({
        id: z.number(),
        isVisible: z.boolean().default(true).optional(),
        includeStops: z.boolean().default(false),
        includeDays: z.boolean().default(false),
        throwIfNotFound: z.boolean().default(false),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `bus:${input.id}:${input.isVisible ? "vis" : "inv"}:${
        input.includeStops ? "stops" : "nostops"
      }:${input.includeDays ? "days" : "nodays"}`;
      const cache = await ctx.cacheGet<BusDetails>(cacheKey);
      if (cache) return cache;
      const bus = await getBusById(ctx.db, {
        id: input.id,
        includeStops: input.includeStops,
        includeDays: input.includeDays,
        isVisible: input.isVisible,
        throwIfNotFound: input.throwIfNotFound,
      });
      return await ctx.cacheSetReturn(cacheKey, bus, LONG_CACHE_TIME_OPTION);
    }),
  addBus: adminProcedure
    .input(
      z.object({
        id: z.number(),
        name: z.string(),
        description: z.string(),
        color: z.string(),
        isVisible: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx.db.orm.public.Bus.create(input).catch(rethrowMutationError);
      const caches = [`bus:all:*`, `bus:${input.id}:*`];
      await ctx.cacheDel(caches);
    }),
  editBus: adminProcedure
    .input(
      z.object({
        id: z.number(),
        tag: z.string().optional().nullable(),
        name: z.string().optional(),
        description: z.string().optional(),
        color: z.string().optional(),
        isVisible: z.boolean().optional(),
        operatingDays: z
          .array(
            z.object({
              day: z.date(),
              isWeekly: z.boolean(),
            }),
          )
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, operatingDays, ...changes } = input;
      const { Bus, BusOperatingDay } = ctx.db.orm.public;
      if (operatingDays) {
        await BusOperatingDay.where({ busId: id }).deleteAndCount();
        if (operatingDays.length)
          await BusOperatingDay.createAndCount(
            operatingDays.map((d) => ({ ...d, busId: id })),
          ).catch(rethrowMutationError);
      }
      const res = requiredRow(
        await Bus.where({ id }).updateFirst({ ...changes, id }),
        "update",
      );
      const caches = [`bus:all:*`, `bus:${input.id}:*`];
      await ctx.cacheDel(caches);
      return res;
    }),
  deleteBus: adminProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requiredRow(
        await ctx.db.orm.public.Bus.where(input).deleteFirst(),
        "delete",
      );
      const caches = [`bus:all:*`, `bus:${input.id}:*`];
      await ctx.cacheDel(caches);
    }),
});
