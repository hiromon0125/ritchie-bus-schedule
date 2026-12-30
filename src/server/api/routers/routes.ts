import type { Database } from "~/server/db";
import { or, and } from "@prisma/orm-postgres/orm-client";
import { getCurrentTimeServer, NEWYORK_TIMEZONE } from "@/util";
import _ from "lodash";
import { DateTime } from "luxon";
import { z } from "zod";
import { type Routes } from "~/server/models";
import {
  adminProcedure,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import { LONG_CACHE_TIME_OPTION, type ThenArg } from "../cacheUtil";
function resetDate(date: Date) {
  date.setUTCFullYear(1970, 0, 1);
  date.setUTCSeconds(0);
  date.setUTCMilliseconds(0);
  return date;
}

function routes(
  db: Database,
  { busId, stopId }: { busId: number; stopId?: number },
) {
  return db.orm.public.Routes.where({ busId }).with(
    (q) => stopId !== undefined && q.where({ stopId }),
  );
}
async function getRoutePaginated(
  db: Database,
  input: {
    busId: number;
    stopId?: number;
    limit: number;
    cursor?: { id: number; index: number } | null;
  },
) {
  const { cursor } = input;
  // The public cursor identifies the first unreturned row, including tied indices.
  const res = await routes(db, input)
    .with(
      (q) =>
        cursor &&
        q.where((r) =>
          or(
            r.index.gt(cursor.index),
            and(r.index.eq(cursor.index), r.id.gte(cursor.id)),
          ),
        ),
    )
    .orderBy([(r) => r.index.asc(), (r) => r.id.asc()])
    .limit(input.limit + 1)
    .all();
  let nextCursor: typeof input.cursor;
  if (res.length > input.limit) {
    const curs = res.pop()!;
    nextCursor = {
      id: curs.id,
      index: curs.index,
    };
  }
  return {
    data: res,
    nextCursor,
  };
}
type ReturnGetRoutePaginated = ThenArg<ReturnType<typeof getRoutePaginated>>;

export const routesRouter = createTRPCRouter({
  getAllByBusId: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `routes:${input.busId}:${input.stopId ?? "undStopId"}`;
      const cached = await ctx.cacheGet<Routes[]>(cacheKey);
      if (cached) return cached;
      const res = await routes(ctx.db, input)
        .orderBy([(r) => r.index.asc(), (r) => r.id.asc()])
        .all();
      return await ctx.cacheSetReturn(cacheKey, res, LONG_CACHE_TIME_OPTION);
    }),
  getAllByBusIdPaginated: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
        limit: z.number().min(1).max(100).default(10),
        cursor: z
          .object({
            id: z.number(),
            index: z.number(),
          })
          .nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `routes:${input.busId}:${input.stopId ?? "undStopId"}:${input.cursor?.id ?? "undCursor"}:${input.limit}`;
      const cached = await ctx.cacheGet<ReturnGetRoutePaginated>(cacheKey);
      if (cached) return cached;
      const result = await getRoutePaginated(ctx.db, input);
      return await ctx.cacheSetReturn<ReturnGetRoutePaginated>(
        cacheKey,
        result,
        LONG_CACHE_TIME_OPTION,
      );
    }),
  updateRoutes: adminProcedure
    .input(
      z.object({
        busId: z.number(),
        stopIds: z.array(z.number()),
        routes: z.array(
          z.object({
            id: z.number().optional(),
            busId: z.number(),
            stopId: z.number(),
            index: z.number(),
            deptTime: z.date(),
            arriTime: z.date().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { busId, stopIds } = input;
      const result = await ctx.db.transaction(async (tx) => {
        const { Routes, BusToStops, Bus } = tx.orm.public;
        const bus = await Bus.where({ id: busId }).firstOrThrow();
        await Routes.where({ busId }).deleteAndCount();
        const links = BusToStops.where({ A: busId });
        const current = new Set(
          (await links.select("B").all()).map((link) => link.B),
        );
        const next = new Set(stopIds);
        const removed = [...current].filter((id) => !next.has(id));
        const added = [...next].filter((id) => !current.has(id));
        if (removed.length)
          await links.where((link) => link.B.in(removed)).deleteAndCount();
        if (added.length)
          await BusToStops.createAndCount(added.map((B) => ({ A: busId, B })));
        const count = input.routes.length
          ? await Routes.createAndCount(
              input.routes.map((route) => ({
                ...route,
                deptTime: resetDate(route.deptTime),
                arriTime: route.arriTime ? resetDate(route.arriTime) : null,
              })),
            )
          : 0;
        // Preserve one result per disconnected stop before the insert and bus results.
        return [...removed.map(() => undefined), { count }, bus];
      });
      const invalidated = await ctx.cacheDel([
        `routes:${input.busId}:*`,
        `stops:bus:${input.busId}`,
        `stops:all:rel:*`,
      ]);
      return [...result, invalidated];
    }),
  getCurrentRouteOfBus: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const now = getCurrentTimeServer().dt.toJSDate();
      const res = await routes(ctx.db, input)
        .where((r) => r.deptTime.gt(now))
        .orderBy((r) => r.deptTime.asc())
        .first();
      return res;
    }),
  isBusOperating: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        isVisible: z.boolean().default(true),
      }),
    )
    .query(async ({ ctx, input }) => {
      const res = await ctx.db.orm.public.Bus.where({
        id: input.busId,
        isVisible: input.isVisible,
      })
        .include("operatingDays")
        .first();
      if (!res) return false;
      const opDay = _.find(res.operatingDays, (opDay) => {
        const { day: dayUTC, isWeekly } = opDay;
        const nowDate = getCurrentTimeServer().nowWeekday;
        const day = DateTime.fromJSDate(dayUTC, {
          zone: NEWYORK_TIMEZONE,
        });
        return (
          (isWeekly && day.weekday === nowDate) ||
          day.diff(DateTime.utc(), "days").days === 0
        );
      });
      return !!opDay;
    }),
  isLastBusFinished: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      /**
       * This is used so that the client does not have to go up the pagination of the routes to check if the last bus has finished.
       * This is useful for when the bus is done for the day and the server guesses that the current route is undefined which the client
       * instead interprets that as the server is unable to fetch the current route thus manually checking on the client side by
       * going from the first route of the day to the very last. This creates a flickering effect and uses unnecessary resources.
       */
      const lastRoute = await routes(ctx.db, input)
        .orderBy((r) => r.deptTime.desc())
        .first();
      if (!lastRoute) return false;
      const lastRouteDate = lastRoute.deptTime;
      const nowDateTime = getCurrentTimeServer().dt;
      const lastRouteUTCDateTime = DateTime.fromJSDate(lastRouteDate, {
        zone: "utc",
      });

      return nowDateTime > lastRouteUTCDateTime;
    }),
  getFirstRouteIndex: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // This is used to determine the first route index by bus id and stop id
      // specifically both as it is not always zero.
      const res = await routes(ctx.db, input)
        .orderBy((r) => r.index.asc())
        .first();
      return res?.index ?? 0;
    }),
});
