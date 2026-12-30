import { requiredRow, rethrowMutationError } from "~/server/mutationErrors";
import type { Database } from "~/server/db";
import { z } from "zod";
import type { Bus, Stops } from "~/server/models";
import {
  adminProcedure,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import type { ThenArg } from "../cacheUtil";

type StopsWithBuses = ThenArg<ReturnType<typeof getAllStop>>;
type StopWithBuses = ThenArg<ReturnType<typeof getStopById>>;

async function getAllStop(
  db: Database,
  params: {
    includeRelatedBus: boolean;
    includeHiddenBus: boolean;
  },
): Promise<(Stops & { buses?: Bus[] })[]> {
  const q = db.orm.public.Stops.orderBy((s) => s.id.asc());
  if (!params.includeRelatedBus) return await q.all();
  return await q
    .include("buses", (b) =>
      params.includeHiddenBus ? b : b.where({ isVisible: true }),
    )
    .all();
}

function getStopById(
  db: Database,
  params: {
    id: number;
    includeHiddenBus: boolean;
  },
) {
  return db.orm.public.Stops.where({ id: params.id })
    .include("buses", (b) =>
      params.includeHiddenBus ? b : b.where({ isVisible: true }),
    )
    .first();
}
export const stopsRouter = createTRPCRouter({
  getAll: publicProcedure
    .input(
      z
        .object({
          includeRelatedBus: z.boolean().optional(),
          includeHiddenBus: z.boolean().optional().default(false),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `stops:all:${input?.includeRelatedBus ? "rel" : "no"}:${
        input?.includeHiddenBus ? "hid" : "vis"
      }`;
      const cache = await ctx.cacheGet<StopsWithBuses>(cacheKey);
      if (cache) return cache;
      const stops = await getAllStop(ctx.db, {
        includeRelatedBus: !!input?.includeRelatedBus,
        includeHiddenBus: !!input?.includeHiddenBus,
      });
      return await ctx.cacheSetReturn(cacheKey, stops);
    }),
  getAllID: publicProcedure.query(async ({ ctx }) => {
    const cacheKey = `stops:all:id`;
    const cache = await ctx.cacheGet<{ id: number }[]>(cacheKey);
    if (cache) return cache;
    const stopIds = await ctx.db.orm.public.Stops.select("id").all();
    return await ctx.cacheSetReturn(cacheKey, stopIds);
  }),
  getOneByID: publicProcedure
    .input(
      z.object({
        id: z.number(),
        includeHiddenBus: z.boolean().optional().default(false),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `stops:${input.id}:${
        input.includeHiddenBus ? "hid" : "vis"
      }`;
      const cache = await ctx.cacheGet<StopWithBuses>(cacheKey);
      if (cache) return cache;
      const res = await getStopById(ctx.db, {
        id: input.id,
        includeHiddenBus: input.includeHiddenBus,
      });
      return await ctx.cacheSetReturn(cacheKey, res);
    }),
  getStopIdsByBusID: publicProcedure
    .input(
      z.object({
        busId: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `stops:bus:${input.busId}`;
      const cache = await ctx.cacheGet<number[]>(cacheKey);
      if (cache) return cache;
      const bus = await ctx.db.orm.public.Bus.where({ id: input.busId })
        .include("stops", (s) => s.select("id").orderBy((s) => s.id.asc()))
        .first();
      const stopIds = bus?.stops.map((s) => s.id) ?? null;
      return await ctx.cacheSetReturn(cacheKey, stopIds);
    }),
  getCoorOfAllStop: publicProcedure.query(async ({ ctx }) => {
    const cacheKey = `stops:coor`;
    const cache =
      await ctx.cacheGet<
        Pick<Stops, "id" | "name" | "tag" | "latitude" | "longitude">[]
      >(cacheKey);
    if (cache) return cache;
    const stops = await ctx.db.orm.public.Stops.select(
      "id",
      "name",
      "tag",
      "latitude",
      "longitude",
    ).all();
    return await ctx.cacheSetReturn(cacheKey, stops);
  }),
  addBusStop: adminProcedure
    .input(
      z.object({
        id: z.number().optional(),
        name: z.string(),
        description: z.string(),
        tag: z.string().optional(),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.id)
        return requiredRow(
          await ctx.db.orm.public.Stops.where({ id: input.id }).updateFirst(
            input,
          ),
          "update",
        );
      await ctx.db.orm.public.Stops.create(input).catch(rethrowMutationError);
      const caches = [`stops:all:*`, `stops:coor`, `stops:${input.id}:*`];
      await ctx.cacheDel(caches);
    }),
  editBusStop: adminProcedure
    .input(
      z.object({
        id: z.number(),
        name: z.string(),
        tag: z.string().optional(),
        description: z.string(),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      requiredRow(
        await ctx.db.orm.public.Stops.where({ id }).updateFirst(data),
        "update",
      );
      const caches = [`stops:all:*`, `stops:coor`, `stops:${input.id}:*`];
      await ctx.cacheDel(caches);
    }),
  deleteBusStop: adminProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requiredRow(
        await ctx.db.orm.public.Stops.where(input).deleteFirst(),
        "delete",
      );
      const caches = [`stops:all:*`, `stops:coor`, `stops:${input.id}:*`];
      await ctx.cacheDel(caches);
    }),
});
